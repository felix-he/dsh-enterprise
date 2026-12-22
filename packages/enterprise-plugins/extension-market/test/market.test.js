// 提交域逻辑单测：frontmatter 解析 / 技能候选 / 技能装配 / 技能判型 / 技能接线，
// 以及插件分支：插件判型路由 / 插件候选过滤 / 家族采集 / 插件装配 / 插件接线与状态码文案。
// 夹具全部为 mkdtempSync 临时目录（beforeEach 建、afterEach 清），不依赖环境变量、不发网络。
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packPluginSource, packSkillDir } from '../lib/extension-pack.js';
import {
  assemblePluginSubmitFields,
  assembleSkillSubmitFields,
  buildMultipart,
  httpMessage,
  listPluginCandidates,
  listSkillCandidates,
  parseSkillFrontmatter,
  resolvePluginTarget,
  resolveSkillDir,
  submitLocalPlugin,
} from '../lib/market.js';

// 临时目录即假 DSH_HOME（skills 根在其下）
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-market-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function writeSkill(name, frontmatter) {
  const skillDir = join(dir, 'skills', name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, 'SKILL.md'), `---\n${frontmatter}\n---\n# ${name}\n`, 'utf8');
}

// 插件夹具：向桌面 node_modules 写入一个包目录。contract=true 声明 dsh.bundle.patch，
// patchFile 控制包根 cordis.patch.yml 是否落盘（false 即「破损包」：声明契约但文件缺失）。
function writePlugin(
  relName,
  {
    name,
    version = '1.0.0',
    description,
    license,
    dshhub,
    dependencies,
    contract = true,
    patchFile = contract,
  } = {},
) {
  const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', ...relName.split('/'));
  mkdirSync(pkgDir, { recursive: true });
  const pkg = { name: name ?? relName, version };
  if (description !== undefined) pkg.description = description;
  if (license !== undefined) pkg.license = license;
  if (dshhub !== undefined) pkg.dshhub = dshhub;
  if (dependencies !== undefined) pkg.dependencies = dependencies;
  if (contract) pkg.dsh = { bundle: { patch: './cordis.patch.yml' } };
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  if (patchFile) writeFileSync(join(pkgDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
  return pkgDir;
}

describe('parseSkillFrontmatter（SKILL.md frontmatter 解析）', () => {
  it('合法平铺通过（name + description）', () => {
    const r = parseSkillFrontmatter('---\nname: grilling\ndescription: 拷问式技术评审\n---\n');
    expect(r.valid).toBe(true);
    expect(r.name).toBe('grilling');
    expect(r.description).toBe('拷问式技术评审');
  });

  it('缺 name 拒绝', () => {
    const r = parseSkillFrontmatter('---\ndescription: d\n---\n');
    expect(r.valid).toBe(false);
    expect(r.reason).toContain('name');
  });

  it('name 非 kebab-case（MySkill）拒绝', () => {
    const r = parseSkillFrontmatter('---\nname: MySkill\ndescription: d\n---\n');
    expect(r.valid).toBe(false);
    expect(r.reason).toContain('kebab');
  });

  it('缺 description 拒绝', () => {
    const r = parseSkillFrontmatter('---\nname: demo\n---\n');
    expect(r.valid).toBe(false);
    expect(r.reason).toContain('description');
  });

  it('布尔键取值非法（maybe）拒绝', () => {
    const r = parseSkillFrontmatter(
      '---\nname: demo\ndescription: d\ndisable-model-invocation: maybe\n---\n',
    );
    expect(r.valid).toBe(false);
    expect(r.reason).toContain('布尔键');
  });

  it("布尔键 'True'（大写）与 '1' 均通过", () => {
    const a = parseSkillFrontmatter('---\nname: demo\ndescription: d\nuser-invocable: True\n---\n');
    expect(a.valid).toBe(true);
    const b = parseSkillFrontmatter('---\nname: demo\ndescription: d\nuser-invocable: 1\n---\n');
    expect(b.valid).toBe(true);
  });

  it('引号值剥除（description 双引号包裹 → 值无引号）', () => {
    const r = parseSkillFrontmatter('---\nname: demo\ndescription: "拷问式评审"\n---\n');
    expect(r.valid).toBe(true);
    expect(r.description).toBe('拷问式评审');
  });

  it('折叠形态（description: > 后跟缩进行）拒绝', () => {
    const r = parseSkillFrontmatter('---\nname: demo\ndescription: >\n  折叠描述\n---\n');
    expect(r.valid).toBe(false);
    expect(r.reason).toContain('description');
  });
});

describe('listSkillCandidates（候选列举）', () => {
  it('仅收录合法目录件并按名排序（缺 SKILL.md / frontmatter 非法 / 非 kebab 目录 / 平铺 .md 均排除）', () => {
    mkdirSync(join(dir, 'skills'), { recursive: true });
    writeSkill('zeta', 'name: zeta\ndescription: 最后一个');
    writeSkill('alpha', 'name: alpha\ndescription: 第一个');
    mkdirSync(join(dir, 'skills', 'no-skill-md')); // 缺 SKILL.md
    writeSkill('bad-frontmatter', 'description: 缺 name'); // frontmatter 非法
    writeSkill('NotKebab', 'name: NotKebab\ndescription: 目录名非法'); // 非 kebab 目录名
    writeFileSync(
      join(dir, 'skills', 'flat.md'),
      '---\nname: flat\ndescription: 平铺文件\n---\n',
      'utf8',
    );
    expect(listSkillCandidates(dir)).toEqual([
      { name: 'alpha', description: '第一个' },
      { name: 'zeta', description: '最后一个' },
    ]);
  });

  it('skills 根不存在 → 空候选', () => {
    expect(listSkillCandidates(dir)).toEqual([]);
  });
});

describe('assembleSkillSubmitFields（提交字段装配）', () => {
  const packed = { skillName: 'demo' };
  const frontmatter = { name: 'demo', description: '描述' };

  it('origin 缺省为 original 且不发 upstreamRepo', () => {
    const fields = assembleSkillSubmitFields({ packed, frontmatter, meta: {} });
    expect(fields.type).toBe('skill');
    expect(fields.name).toBe('demo');
    expect(fields.origin).toBe('original');
    expect(fields).not.toHaveProperty('upstreamRepo');
  });

  it('origin=upstream 缺 upstreamRepo 抛中文错误', () => {
    expect(() =>
      assembleSkillSubmitFields({ packed, frontmatter, meta: { origin: 'upstream' } }),
    ).toThrow(/upstreamRepo/);
  });

  it('displayName 省略不发、提供才发', () => {
    expect(assembleSkillSubmitFields({ packed, frontmatter, meta: {} })).not.toHaveProperty(
      'displayName',
    );
    const fields = assembleSkillSubmitFields({
      packed,
      frontmatter,
      meta: { displayName: '展示名' },
    });
    expect(fields.displayName).toBe('展示名');
  });

  it('description 缺省回落 frontmatter、显式提供优先', () => {
    expect(assembleSkillSubmitFields({ packed, frontmatter, meta: {} }).description).toBe('描述');
    expect(
      assembleSkillSubmitFields({ packed, frontmatter, meta: { description: '显式描述' } })
        .description,
    ).toBe('显式描述');
  });

  it('frontmatter description 超 1024 截断为前 1024 字符；显式 description 超限抛错', () => {
    const long = '长'.repeat(2000);
    const fields = assembleSkillSubmitFields({
      packed,
      frontmatter: { ...frontmatter, description: long },
      meta: {},
    });
    expect(fields.description).toBe(long.slice(0, 1024));
    expect(() =>
      assembleSkillSubmitFields({ packed, frontmatter, meta: { description: long } }),
    ).toThrow(/1024/);
  });

  it('upstreamVersion / license 非空才发', () => {
    const empty = assembleSkillSubmitFields({
      packed,
      frontmatter,
      meta: { upstreamVersion: '', license: '  ' },
    });
    expect(empty).not.toHaveProperty('upstreamVersion');
    expect(empty).not.toHaveProperty('license');
    const full = assembleSkillSubmitFields({
      packed,
      frontmatter,
      meta: {
        origin: 'upstream',
        upstreamRepo: 'https://example.com/repo',
        upstreamVersion: 'v1.2.3',
        license: 'MIT',
      },
    });
    expect(full.upstreamRepo).toBe('https://example.com/repo');
    expect(full.upstreamVersion).toBe('v1.2.3');
    expect(full.license).toBe('MIT');
  });

  it('绝不装配 version 与 siblingPackages（服务端拒绝客户端携带）', () => {
    const fields = assembleSkillSubmitFields({ packed, frontmatter, meta: {} });
    expect(fields).not.toHaveProperty('version');
    expect(fields).not.toHaveProperty('siblingPackages');
  });
});

describe('resolveSkillDir（技能目录判型）', () => {
  it('命中：ok + dir + frontmatter', () => {
    writeSkill('demo', 'name: demo\ndescription: 判型');
    const r = resolveSkillDir(dir, 'demo');
    expect(r.ok).toBe(true);
    expect(r.dir).toBe(join(dir, 'skills', 'demo'));
    expect(r.frontmatter).toEqual({ name: 'demo', description: '判型' });
  });

  it('目录不存在 → miss', () => {
    expect(resolveSkillDir(dir, 'absent')).toEqual({ ok: false, miss: true });
  });

  it('缺 SKILL.md → 原因含「平铺」形态引导', () => {
    mkdirSync(join(dir, 'skills', 'hollow'), { recursive: true });
    const r = resolveSkillDir(dir, 'hollow');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('平铺');
  });

  it('frontmatter 非法 → 原因含「运行时不会装载」', () => {
    writeSkill('broken', 'description: 缺 name');
    const r = resolveSkillDir(dir, 'broken');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('运行时不会装载');
  });

  it('target 含 / 或非 kebab 形态 → 同按未命中处理', () => {
    expect(resolveSkillDir(dir, 'a/b').miss).toBe(true);
    expect(resolveSkillDir(dir, 'MySkill').miss).toBe(true);
    expect(resolveSkillDir(dir, '').miss).toBe(true);
  });
});

describe('提交链路接线（packSkillDir → assembleSkillSubmitFields → buildMultipart）', () => {
  it('真件装配与 multipart 拼装契约', () => {
    const skillDir = join(dir, 'skills', 'demo');
    mkdirSync(join(skillDir, 'references'), { recursive: true });
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: demo\ndescription: 接线用技能\n---\n# demo\n',
      'utf8',
    );
    writeFileSync(join(skillDir, 'references', 'x.md'), '支撑文件\n', 'utf8');

    const packed = packSkillDir(skillDir);
    expect(packed.skillName).toBe('demo');
    expect(packed.fileCount).toBe(2); // SKILL.md + references/x.md

    const frontmatter = parseSkillFrontmatter(readFileSync(join(skillDir, 'SKILL.md'), 'utf8'));
    const fields = assembleSkillSubmitFields({ packed, frontmatter, meta: {} });
    expect(fields.name).toBe('demo');
    expect(fields.description).toBe('接线用技能');

    const { body, contentType } = buildMultipart(
      fields,
      `${packed.skillName}.tar`,
      packed.tarBuffer,
    );
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(contentType).toContain('boundary=');
    const text = body.toString('utf8');
    expect(text).toContain('name="bundle"');
    expect(text).toContain('filename="demo.tar"');
    // fields 值出现在 multipart 文本体中（type/origin/name/description 为装配产物）
    expect(text).toContain('form-data; name="type"');
    expect(text).toContain('original');
    expect(text).toContain('接线用技能');
  });
});

describe('resolvePluginTarget profile', () => {
  it('web profile 解析 profiles/web/node_modules', () => {
    const pkgDir = join(dir, 'profiles', 'web', 'node_modules', '@scope', 'pkg');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({
        name: '@scope/pkg',
        version: '1.0.0',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'utf8',
    );
    writeFileSync(join(pkgDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
    const r = resolvePluginTarget(dir, '@scope/pkg', 'web');
    expect(r.ok).toBe(true);
    expect(r.mainDir).toBe(join(dir, 'profiles', 'web', 'node_modules', '@scope', 'pkg'));
  });

  it('非法 profile → miss（不拼穿越路径）', () => {
    expect(resolvePluginTarget(dir, 'dsh-cost-meter', '..').miss).toBe(true);
  });
});

describe('resolvePluginTarget（插件包判型）', () => {
  it('合格主包命中：ok + mainDir + pkg + 空家族', () => {
    writePlugin('dsh-cost-meter', { dshhub: { displayName: '成本计', summary: '会话成本统计' } });
    const r = resolvePluginTarget(dir, 'dsh-cost-meter');
    expect(r.ok).toBe(true);
    expect(r.mainDir).toBe(join(dir, 'profiles', 'desktop', 'node_modules', 'dsh-cost-meter'));
    expect(r.pkg.name).toBe('dsh-cost-meter');
    expect(r.pkg.version).toBe('1.0.0');
    expect(r.siblings).toEqual([]);
  });

  it('scoped 包名命中', () => {
    writePlugin('@scope/pkg');
    const r = resolvePluginTarget(dir, '@scope/pkg');
    expect(r.ok).toBe(true);
    expect(r.pkg.name).toBe('@scope/pkg');
  });

  it('@deepseek-ai 域 → 官方引导原因', () => {
    writePlugin('@deepseek-ai/cosmokit');
    const r = resolvePluginTarget(dir, '@deepseek-ai/cosmokit');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('官方 DeepSeek 包不属于企业市场对象');
  });

  it('@local 域 → 企业内部管理引导原因', () => {
    writePlugin('@local/extension-market');
    const r = resolvePluginTarget(dir, '@local/extension-market');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('preset_submit');
  });

  it('家族成员（有契约）→ 引导提交主包', () => {
    writePlugin('dsh-mnemon');
    writePlugin('dsh-mnemon-strategy-general');
    const r = resolvePluginTarget(dir, 'dsh-mnemon-strategy-general');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('家族');
    expect(r.reason).toContain('主包 dsh-mnemon');
  });

  it('家族成员（无契约）→ 同样引导主包（家族路由先于契约校验）', () => {
    writePlugin('dsh-mnemon');
    writePlugin('dsh-mnemon-provider', { contract: false });
    const r = resolvePluginTarget(dir, 'dsh-mnemon-provider');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('主包 dsh-mnemon');
  });

  it('依赖库（无插件契约）→ 契约原因', () => {
    writePlugin('yaml', { contract: false, description: 'YAML parser' });
    const r = resolvePluginTarget(dir, 'yaml');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('插件契约');
  });

  it('破损包（声明契约但缺 cordis.patch.yml）→ 契约原因', () => {
    writePlugin('broken-pkg', { patchFile: false });
    const r = resolvePluginTarget(dir, 'broken-pkg');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('插件契约');
  });

  it('版本非 semver → 版本预检原因', () => {
    writePlugin('bad-version', { version: '1.0' });
    const r = resolvePluginTarget(dir, 'bad-version');
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.reason).toContain('semver');
  });

  it('目录不存在 → miss', () => {
    expect(resolvePluginTarget(dir, 'absent-pkg')).toEqual({ ok: false, miss: true });
  });

  it('路径形态 / 大写 / 多段 / 点段输入 → 同按未命中处理', () => {
    writePlugin('dsh-cost-meter');
    expect(resolvePluginTarget(dir, 'D:\\work\\x').miss).toBe(true);
    expect(resolvePluginTarget(dir, '../x').miss).toBe(true);
    expect(resolvePluginTarget(dir, '@scope/pkg/sub').miss).toBe(true);
    expect(resolvePluginTarget(dir, 'Foo').miss).toBe(true);
    expect(resolvePluginTarget(dir, '').miss).toBe(true);
    expect(resolvePluginTarget(dir, '.').miss).toBe(true);
    expect(resolvePluginTarget(dir, '..').miss).toBe(true);
  });
});

describe('submitLocalPlugin（未命中与分流契约）', () => {
  it('resolve 未命中 → ok:false 且 miss:true', async () => {
    const r = await submitLocalPlugin(dir, 'absent-pkg-submit', {});
    expect(r.ok).toBe(false);
    expect(r.miss).toBe(true);
    expect(r.message).toBe('未找到可提交的插件包「absent-pkg-submit」');
  });

  it('命中但不可提交 → ok:false 且无 miss', async () => {
    writePlugin('broken-pkg', { patchFile: false });
    const r = await submitLocalPlugin(dir, 'broken-pkg', {});
    expect(r.ok).toBe(false);
    expect(r.miss).toBeUndefined();
    expect(r.message.length).toBeGreaterThan(0);
  });

  it('plugin_submit 候选路径：仅 miss===true，不依赖文案前缀', () => {
    const shouldListCandidates = (pluginResult) => !pluginResult.ok && pluginResult.miss === true;
    expect(
      shouldListCandidates({
        ok: false,
        miss: true,
        message: '未找到可提交的插件包「x」',
      }),
    ).toBe(true);
    expect(
      shouldListCandidates({
        ok: false,
        message: '未找到可提交的插件包因其它原因导致失败',
      }),
    ).toBe(false);
  });
});

describe('listPluginCandidates（插件候选列举）', () => {
  it('三过滤 + 家族排除 + 破损包排除：候选仅合格独立主包', () => {
    writePlugin('dsh-cost-meter', { dshhub: { summary: '成本统计' } });
    writePlugin('dsh-cost-meter-helper'); // 家族关联包（合格但随主包提交，不单列）
    writePlugin('yaml', { contract: false }); // 依赖库（无契约）
    writePlugin('@deepseek-ai/cosmokit'); // 官方域
    writePlugin('@local/extension-market'); // 企业内部管理域
    writePlugin('broken-pkg', { patchFile: false }); // 破损包
    expect(listPluginCandidates(dir)).toEqual([
      { name: 'dsh-cost-meter', version: '1.0.0', description: '成本统计' },
    ]);
  });

  it('dshhub.summary 优先于 package.json description，均缺省回落空串', () => {
    writePlugin('with-summary', { dshhub: { summary: '市场摘要' }, description: '包描述' });
    writePlugin('with-pkg-desc', { description: '包描述' });
    writePlugin('no-desc');
    const candidates = listPluginCandidates(dir);
    expect(candidates.find((c) => c.name === 'with-summary').description).toBe('市场摘要');
    expect(candidates.find((c) => c.name === 'with-pkg-desc').description).toBe('包描述');
    expect(candidates.find((c) => c.name === 'no-desc').description).toBe('');
  });

  it('node_modules 根不存在 → 空候选', () => {
    expect(listPluginCandidates(dir)).toEqual([]);
  });

  it('按名码元序排序', () => {
    writePlugin('z-plugin');
    writePlugin('a-plugin');
    writePlugin('m-plugin');
    expect(listPluginCandidates(dir).map((c) => c.name)).toEqual([
      'a-plugin',
      'm-plugin',
      'z-plugin',
    ]);
  });
});

describe('家族关联包采集（前缀规则）', () => {
  it('恰收主包名前缀包（含无契约），通用库与官方库不入家族', () => {
    writePlugin('dsh-mnemon', { license: 'MIT' });
    writePlugin('dsh-mnemon-strategy-general');
    writePlugin('dsh-mnemon-provider', { contract: false });
    writePlugin('yaml', { contract: false });
    writePlugin('@deepseek-ai/cosmokit');
    const r = resolvePluginTarget(dir, 'dsh-mnemon');
    expect(r.ok).toBe(true);
    expect(r.siblings.map((s) => s.name)).toEqual([
      'dsh-mnemon-provider',
      'dsh-mnemon-strategy-general',
    ]);
  });

  it('scoped 主包按全名前缀采集', () => {
    writePlugin('@scope/pkg');
    writePlugin('@scope/pkg-extra');
    writePlugin('@scope/other');
    writePlugin('pkg-extra');
    const r = resolvePluginTarget(dir, '@scope/pkg');
    expect(r.ok).toBe(true);
    expect(r.siblings.map((s) => s.name)).toEqual(['@scope/pkg-extra']);
  });

  it('不读依赖图：主包 dependencies 不含的关联包仍采集', () => {
    writePlugin('family-main', { dependencies: {} });
    writePlugin('family-main-lonely', { contract: false });
    const r = resolvePluginTarget(dir, 'family-main');
    expect(r.siblings.map((s) => s.name)).toEqual(['family-main-lonely']);
  });

  it('独立插件空家族', () => {
    writePlugin('dsh-cost-meter');
    writePlugin('yaml', { contract: false });
    const r = resolvePluginTarget(dir, 'dsh-cost-meter');
    expect(r.siblings).toEqual([]);
  });
});

describe('assemblePluginSubmitFields（插件提交字段装配）', () => {
  const packed = { mainName: 'demo-plugin', mainVersion: '1.2.3' };

  it('type/name/version 必发；空家族省略 siblingPackages', () => {
    const fields = assemblePluginSubmitFields({ packed, siblings: [], pkg: {}, meta: {} });
    expect(fields).toEqual({
      type: 'plugin',
      name: 'demo-plugin',
      version: '1.2.3',
      origin: 'original',
    });
    expect(fields).not.toHaveProperty('siblingPackages');
  });

  it('siblingPackages 非空才发且为 JSON 数组字符串', () => {
    const fields = assemblePluginSubmitFields({
      packed,
      siblings: [{ name: 'demo-plugin-a' }, { name: 'demo-plugin-b' }],
      pkg: {},
      meta: {},
    });
    expect(fields.siblingPackages).toBe('["demo-plugin-a","demo-plugin-b"]');
  });

  it('dshhub.summary 优先于 pkg.description；自动链截 1024', () => {
    const fields = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { description: 'x'.repeat(2000), dshhub: { summary: '市场摘要' } },
      meta: {},
    });
    expect(fields.description).toBe('市场摘要');
    const noSummary = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { description: 'x'.repeat(2000) },
      meta: {},
    });
    expect(noSummary.description).toBe('x'.repeat(1024));
  });

  it('displayName：dshhub 自动截 128、显式超限抛错、显式优先', () => {
    const auto = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { dshhub: { displayName: 'x'.repeat(200) } },
      meta: {},
    });
    expect(auto.displayName).toBe('x'.repeat(128));
    expect(() =>
      assemblePluginSubmitFields({
        packed,
        siblings: [],
        pkg: {},
        meta: { displayName: 'x'.repeat(129) },
      }),
    ).toThrow(/128/);
    const explicit = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { dshhub: { displayName: '自动名' } },
      meta: { displayName: '显式名' },
    });
    expect(explicit.displayName).toBe('显式名');
  });

  it('license：pkg.license 截 128、显式超限抛错、非字符串视未声明', () => {
    const auto = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { license: 'x'.repeat(200) },
      meta: {},
    });
    expect(auto.license).toBe('x'.repeat(128));
    expect(() =>
      assemblePluginSubmitFields({
        packed,
        siblings: [],
        pkg: {},
        meta: { license: 'x'.repeat(129) },
      }),
    ).toThrow(/128/);
    const none = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: { license: { type: 'MIT' } },
      meta: {},
    });
    expect(none).not.toHaveProperty('license');
  });

  it('origin/upstream 依赖校验与 upstreamVersion 仅显式', () => {
    expect(() =>
      assemblePluginSubmitFields({ packed, siblings: [], pkg: {}, meta: { origin: 'upstream' } }),
    ).toThrow(/upstreamRepo/);
    const up = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: {},
      meta: { origin: 'upstream', upstreamRepo: 'https://example.com/repo' },
    });
    expect(up.upstreamRepo).toBe('https://example.com/repo');
    // original 时提供 upstreamRepo 被忽略不发；upstreamVersion 不自动填充（即便 pkg 有 version）
    const orig = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: {},
      meta: { upstreamRepo: 'https://example.com/repo' },
    });
    expect(orig).not.toHaveProperty('upstreamRepo');
    expect(orig).not.toHaveProperty('upstreamVersion');
    const withUv = assemblePluginSubmitFields({
      packed,
      siblings: [],
      pkg: {},
      meta: { upstreamVersion: 'v2' },
    });
    expect(withUv.upstreamVersion).toBe('v2');
    expect(() =>
      assemblePluginSubmitFields({
        packed,
        siblings: [],
        pkg: {},
        meta: { upstreamVersion: 'x'.repeat(65) },
      }),
    ).toThrow(/64/);
  });

  it('显式 description 超限抛错（用户文本不静默截断）', () => {
    expect(() =>
      assemblePluginSubmitFields({
        packed,
        siblings: [],
        pkg: {},
        meta: { description: 'x'.repeat(1025) },
      }),
    ).toThrow(/1024/);
  });
});

describe('插件链路接线（packPluginSource → assemblePluginSubmitFields → buildMultipart）', () => {
  it('真件装配与 multipart 拼装契约（含 siblingPackages 部件与 bundle 文件部件）', () => {
    const mainDir = writePlugin('demo-family', { license: 'MIT', description: '家族主包' });
    const sibDir = writePlugin('demo-family-extra', { contract: false });
    const packed = packPluginSource(mainDir, [sibDir]);
    expect(packed.mainName).toBe('demo-family');
    expect(packed.mainVersion).toBe('1.0.0');
    const fields = assemblePluginSubmitFields({
      packed,
      siblings: [{ name: 'demo-family-extra' }],
      pkg: JSON.parse(readFileSync(join(mainDir, 'package.json'), 'utf8')),
      meta: {},
    });
    expect(fields.siblingPackages).toBe('["demo-family-extra"]');
    expect(fields.license).toBe('MIT');
    expect(fields.description).toBe('家族主包');
    const { body, contentType } = buildMultipart(
      fields,
      `${packed.mainName}.tar`,
      packed.tarBuffer,
    );
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(contentType).toContain('boundary=');
    const text = body.toString('utf8');
    expect(text).toContain('name="siblingPackages"');
    expect(text).toContain('["demo-family-extra"]');
    expect(text).toContain('name="bundle"');
    expect(text).toContain('filename="demo-family.tar"');
  });
});

describe('httpMessage（状态码文案）', () => {
  it('409 version_conflict 引导提升版本号', () => {
    expect(httpMessage(409, { error: 'version_conflict' })).toContain('提升 version');
  });

  it('其余 409 走通用分支', () => {
    expect(httpMessage(409, { error: 'other' })).toBe('提交失败（HTTP 409）');
    expect(httpMessage(409)).toBe('提交失败（HTTP 409）');
  });

  it('413 类型中性（不含「技能」措辞）', () => {
    const msg = httpMessage(413, {});
    expect(msg).toContain('MiB');
    expect(msg).not.toContain('技能');
  });
});
