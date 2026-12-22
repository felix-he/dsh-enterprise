import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  packTar,
  resolveWebProfileLink,
  runCloudHomeMaterialize,
  writeArtifactCrypto,
} from '../../src/index.js';

// 测试用 ed25519 密钥对：不依赖本机 keys/（该目录不入库）
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const TEST_MATERIALIZE_ACCOUNT = { username: 'test', displayName: null as string | null };

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('runCloudHomeMaterialize', () => {
  it('写入 web profile link 依赖且无 junction', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    mkdirSync(join(homeDir, 'skills', 'keep'), { recursive: true });
    writeFileSync(join(homeDir, 'skills', 'keep', 'SKILL.md'), '# stay\n');

    const payload = {
      serverUrl: 'http://127.0.0.1',
      signingPublicKey: pub,
      trustedPublicKeys: [pub],
      artifact: {
        artifactId: 'ent',
        version: '0.1.0',
        manifestSha256: manifestHash,
        downloadUrl: '/artifact.tar',
      },
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account: TEST_MATERIALIZE_ACCOUNT,
      credentials: { enterpriseKb: 'kb-tok' },
    };

    const out = await runCloudHomeMaterialize(homeDir, payload, async (_url, dest) => {
      copyFileSync(tarPath, dest);
    });
    expect(out.ok).toBe(true);
    const webPkg = JSON.parse(
      readFileSync(join(homeDir, 'profiles', 'web', 'package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(webPkg.dependencies['@local/ui-brand']).toBe('link:../../enterprise/plugins/ui-brand');
    expect(
      resolveWebProfileLink(homeDir, webPkg.dependencies['@local/ui-brand']!).replace(/\\/g, '/'),
    ).toBe(join(homeDir, 'enterprise', 'plugins', 'ui-brand').replace(/\\/g, '/'));
    const junction = join(homeDir, 'profiles', 'web', 'node_modules', '@local', 'ui-brand');
    expect(existsSync(junction)).toBe(false);
    expect(existsSync(join(homeDir, 'skills', 'keep', 'SKILL.md'))).toBe(true);
    const creds = readFileSync(join(homeDir, '.credentials.yaml'), 'utf8');
    expect(creds).toContain('ENTERPRISE_KB: kb-tok');
    expect(creds).not.toContain('DEEPSEEK');

    const patch = readFileSync(join(homeDir, 'profiles', 'web', 'cordis.patch.yml'), 'utf8');
    expect(patch).toContain('documentsDirectory: /dsh-home');
    const workspaceControllerIds = patch
      .split('\n')
      .filter((line) => line.trim() === '- id: workspace-controller');
    expect(workspaceControllerIds).toHaveLength(1);
    expect(patch).toContain('remoteAccess: trusted-host');
    const mnemonIds = patch.split('\n').filter((line) => line.trim() === '- id: mnemon');
    expect(mnemonIds).toHaveLength(1);

    const entConfigPath = join(homeDir, '.dsh-enterprise', 'config.json');
    expect(existsSync(entConfigPath)).toBe(true);
    expect(JSON.parse(readFileSync(entConfigPath, 'utf8'))).toEqual({
      serverUrl: 'http://127.0.0.1',
    });
    expect(readFileSync(entConfigPath, 'utf8').endsWith('\n')).toBe(true);

    const accountPath = join(homeDir, 'enterprise-account.json');
    expect(existsSync(accountPath)).toBe(true);
    expect(JSON.parse(readFileSync(accountPath, 'utf8'))).toEqual({
      username: 'test',
      displayName: null,
    });
    expect(readFileSync(accountPath, 'utf8').endsWith('\n')).toBe(true);
  });

  it('物化写入 enterprise-account.json 仅 username/displayName，内容不变则不重写', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);

    const account = { username: 'test', displayName: 'Test' as string | null };
    const payload = {
      serverUrl: 'http://127.0.0.1',
      signingPublicKey: pub,
      trustedPublicKeys: [pub],
      artifact: {
        artifactId: 'ent',
        version: '0.1.0',
        manifestSha256: manifestHash,
        downloadUrl: '/artifact.tar',
      },
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account,
      credentials: {},
    };
    const download = async (_url: string, dest: string) => {
      copyFileSync(tarPath, dest);
    };

    const first = await runCloudHomeMaterialize(homeDir, payload, download);
    expect(first.ok).toBe(true);
    const accountPath = join(homeDir, 'enterprise-account.json');
    const expectedText = `${JSON.stringify(account)}\n`;
    expect(readFileSync(accountPath, 'utf8')).toBe(expectedText);
    const mtimeMs = statSync(accountPath).mtimeMs;

    const second = await runCloudHomeMaterialize(homeDir, payload, download);
    expect(second.ok).toBe(true);
    expect(readFileSync(accountPath, 'utf8')).toBe(expectedText);
    expect(statSync(accountPath).mtimeMs).toBe(mtimeMs);
  });

  it('enterpriseConfigServerUrl 只改 home config，artifact 下载仍用 payload.serverUrl', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    const payload = {
      serverUrl: 'http://192.168.20.167:3000',
      signingPublicKey: pub,
      trustedPublicKeys: [pub],
      artifact: {
        artifactId: 'ent',
        version: '0.1.0',
        manifestSha256: manifestHash,
        downloadUrl: '/artifact.tar',
      },
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account: TEST_MATERIALIZE_ACCOUNT,
      credentials: {},
    };
    let downloadUrl = '';
    const out = await runCloudHomeMaterialize(
      homeDir,
      payload,
      async (url, dest) => {
        downloadUrl = url;
        copyFileSync(tarPath, dest);
      },
      { enterpriseConfigServerUrl: 'http://server:3000' },
    );
    expect(out.ok).toBe(true);
    expect(downloadUrl).toBe('http://192.168.20.167:3000/artifact.tar');
    const entConfigPath = join(homeDir, '.dsh-enterprise', 'config.json');
    expect(JSON.parse(readFileSync(entConfigPath, 'utf8'))).toEqual({
      serverUrl: 'http://server:3000',
    });
  });

  it('物化写入 .dsh-enterprise/config.json 仅 serverUrl，内容不变则不重写', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);

    const serverUrl = 'http://control.example/';
    const payload = {
      serverUrl,
      signingPublicKey: pub,
      trustedPublicKeys: [pub],
      artifact: {
        artifactId: 'ent',
        version: '0.1.0',
        manifestSha256: manifestHash,
        downloadUrl: '/artifact.tar',
      },
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account: TEST_MATERIALIZE_ACCOUNT,
      credentials: {},
    };
    const download = async (_url: string, dest: string) => {
      copyFileSync(tarPath, dest);
    };

    const first = await runCloudHomeMaterialize(homeDir, payload, download);
    expect(first.ok).toBe(true);
    const entConfigPath = join(homeDir, '.dsh-enterprise', 'config.json');
    const expectedText = `${JSON.stringify({ serverUrl: 'http://control.example' })}\n`;
    expect(readFileSync(entConfigPath, 'utf8')).toBe(expectedText);
    const mtimeMs = statSync(entConfigPath).mtimeMs;

    const second = await runCloudHomeMaterialize(homeDir, payload, download);
    expect(second.ok).toBe(true);
    expect(readFileSync(entConfigPath, 'utf8')).toBe(expectedText);
    expect(statSync(entConfigPath).mtimeMs).toBe(mtimeMs);
  });

  it('验签失败不改已有 enterprise 树', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    mkdirSync(join(homeDir, 'enterprise', 'plugins', 'keep-me'), { recursive: true });
    writeFileSync(join(homeDir, 'enterprise', 'plugins', 'keep-me', 'marker.txt'), 'old\n');
    const payload = {
      serverUrl: 'http://127.0.0.1',
      signingPublicKey: pub,
      trustedPublicKeys: [pub],
      artifact: {
        artifactId: 'ent',
        version: '0.1.0',
        manifestSha256: 'deadbeef',
        downloadUrl: '/bad.tar',
      },
      presets: [],
      modelProfile: { catalogProviders: [], customProviders: [] },
      deepseekApiKey: null,
      account: TEST_MATERIALIZE_ACCOUNT,
      credentials: {},
    };
    const badTar = mkdtempSync(join(tmpdir(), 'bad-'));
    cleanups.push(badTar);
    writeFileSync(join(badTar, 'manifest.json'), '{}');
    const tarPath = `${badTar}.tar`;
    await packTar(badTar, tarPath);
    const out = await runCloudHomeMaterialize(homeDir, payload, async (_u, dest) => {
      copyFileSync(tarPath, dest);
    });
    expect(out.ok).toBe(false);
    expect(
      readFileSync(join(homeDir, 'enterprise', 'plugins', 'keep-me', 'marker.txt'), 'utf8'),
    ).toBe('old\n');
  });

  it('trim-profile 无效时不改 enterprise 套件目录', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(join(artifactDir, 'trim-profile.json'), '{ not-json\n');
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    mkdirSync(join(homeDir, 'enterprise', 'plugins', 'keep-suite'), { recursive: true });
    writeFileSync(join(homeDir, 'enterprise', 'plugins', 'keep-suite', 'marker.txt'), 'suite\n');

    const out = await runCloudHomeMaterialize(
      homeDir,
      {
        serverUrl: 'http://127.0.0.1',
        signingPublicKey: pub,
        trustedPublicKeys: [pub],
        artifact: {
          artifactId: 'ent',
          version: '0.1.0',
          manifestSha256: manifestHash,
          downloadUrl: '/artifact.tar',
        },
        presets: [],
        modelProfile: { catalogProviders: [], customProviders: [] },
        deepseekApiKey: null,
        account: TEST_MATERIALIZE_ACCOUNT,
        credentials: {},
      },
      async (_u, dest) => {
        copyFileSync(tarPath, dest);
      },
    );
    expect(out.ok).toBe(false);
    expect(
      readFileSync(join(homeDir, 'enterprise', 'plugins', 'keep-suite', 'marker.txt'), 'utf8'),
    ).toBe('suite\n');
  });

  it('专家 bundle sha 不符时保留原专家目录', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    mkdirSync(join(homeDir, 'enterprise', 'presets', 'expert-a'), { recursive: true });
    writeFileSync(join(homeDir, 'enterprise', 'presets', 'expert-a', 'marker.txt'), 'keep\n');

    const presetTarDir = mkdtempSync(join(tmpdir(), 'preset-tar-'));
    cleanups.push(presetTarDir);
    const presetSrc = join(presetTarDir, 'expert-a');
    mkdirSync(presetSrc, { recursive: true });
    writeFileSync(
      join(presetSrc, 'package.json'),
      `${JSON.stringify({ name: '@local/dsh-expert-a-preset' }, null, 2)}\n`,
    );
    const presetTarPath = join(presetTarDir, 'expert-a.tar');
    await packTar(presetSrc, presetTarPath);
    const wrongSha = '0'.repeat(64);

    const out = await runCloudHomeMaterialize(
      homeDir,
      {
        serverUrl: 'http://127.0.0.1',
        signingPublicKey: pub,
        trustedPublicKeys: [pub],
        artifact: {
          artifactId: 'ent',
          version: '0.1.0',
          manifestSha256: manifestHash,
          downloadUrl: '/artifact.tar',
        },
        presets: [
          {
            presetId: 'expert-a',
            version: '1',
            bundleUrl: '/preset.tar',
            bundleSha256: wrongSha,
          },
        ],
        modelProfile: { catalogProviders: [], customProviders: [] },
        deepseekApiKey: null,
        account: TEST_MATERIALIZE_ACCOUNT,
        credentials: {},
      },
      async (url, dest) => {
        if (url.endsWith('artifact.tar') || url.includes('artifact')) {
          copyFileSync(tarPath, dest);
        } else {
          copyFileSync(presetTarPath, dest);
        }
      },
    );
    expect(out.ok).toBe(false);
    expect(
      readFileSync(join(homeDir, 'enterprise', 'presets', 'expert-a', 'marker.txt'), 'utf8'),
    ).toBe('keep\n');
    expect(existsSync(join(homeDir, 'enterprise', 'plugins', 'ui-brand'))).toBe(false);
  });

  const FAKE_DEEPSEEK = 'sk-test-deepseek';
  const FAKE_PROVIDER_KEY = 'sk-test-openai-custom';

  async function materializeWithModelPayload(
    homeDir: string,
    modelProfile: {
      catalogProviders: Array<Record<string, unknown>>;
      customProviders: Array<Record<string, unknown>>;
      defaultModel?: unknown;
    },
    deepseekApiKey: string | null,
    credentials: { enterpriseKb?: string } = { enterpriseKb: 'kb-tok' },
  ): Promise<void> {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-model-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const out = await runCloudHomeMaterialize(
      homeDir,
      {
        serverUrl: 'http://127.0.0.1',
        signingPublicKey: pub,
        trustedPublicKeys: [pub],
        artifact: {
          artifactId: 'ent',
          version: '0.1.0',
          manifestSha256: manifestHash,
          downloadUrl: '/artifact.tar',
        },
        presets: [],
        modelProfile: modelProfile as {
          catalogProviders: [];
          customProviders: [];
        },
        deepseekApiKey,
        account: TEST_MATERIALIZE_ACCOUNT,
        credentials,
      },
      async (_url, dest) => {
        copyFileSync(tarPath, dest);
      },
    );
    expect(out.ok).toBe(true);
  }

  it('物化前已有 mnemon 条目时保留其他 config 并覆盖 remoteAccess', async () => {
    const artifactDir = mkdtempSync(join(tmpdir(), 'artifact-'));
    cleanups.push(artifactDir);
    const pluginDir = join(artifactDir, 'enterprise', 'plugins', 'ui-brand');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'package.json'),
      `${JSON.stringify({ name: '@local/ui-brand', version: '0.1.0' }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 1, patches: [] }, null, 2)}\n`,
    );
    writeFileSync(
      join(artifactDir, 'build-manifest.json'),
      `${JSON.stringify({ desktopVersion: '0.2.2-rc.5' }, null, 2)}\n`,
    );
    writeArtifactCrypto(artifactDir, { artifactId: 'ent', artifactVersion: '0.1.0' }, priv, pub);
    const manifestHash = createHash('sha256')
      .update(readFileSync(join(artifactDir, 'manifest.json')))
      .digest('hex');
    const tarPath = `${artifactDir}.tar`;
    await packTar(artifactDir, tarPath);

    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    const webPatchPath = join(homeDir, 'profiles', 'web', 'cordis.patch.yml');
    mkdirSync(join(homeDir, 'profiles', 'web'), { recursive: true });
    writeFileSync(
      webPatchPath,
      [
        '- id: mnemon',
        '  name: dsh-mnemon',
        '  config:',
        '    storageScope: workspace',
        '    remoteAccess: read-only',
      ].join('\n') + '\n',
      'utf8',
    );

    const out = await runCloudHomeMaterialize(
      homeDir,
      {
        serverUrl: 'http://127.0.0.1',
        signingPublicKey: pub,
        trustedPublicKeys: [pub],
        artifact: {
          artifactId: 'ent',
          version: '0.1.0',
          manifestSha256: manifestHash,
          downloadUrl: '/artifact.tar',
        },
        presets: [],
        modelProfile: { catalogProviders: [], customProviders: [] },
        deepseekApiKey: null,
        account: TEST_MATERIALIZE_ACCOUNT,
        credentials: {},
      },
      async (_url, dest) => {
        copyFileSync(tarPath, dest);
      },
    );
    expect(out.ok).toBe(true);

    const patch = readFileSync(webPatchPath, 'utf8');
    expect(patch).toContain('storageScope: workspace');
    expect(patch).toContain('remoteAccess: trusted-host');
    expect(patch).not.toContain('remoteAccess: read-only');
    const mnemonIds = patch.split('\n').filter((line) => line.trim() === '- id: mnemon');
    expect(mnemonIds).toHaveLength(1);
  });

  it('有 deepseekApiKey 时写入凭据且 patch 不含密钥明文', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    await materializeWithModelPayload(
      homeDir,
      {
        catalogProviders: [
          {
            providerId: 'openai',
            displayName: 'OpenAI',
            protocol: 'openai-completions',
            baseUrl: 'https://api.openai.com/v1',
            apiKeyEnv: 'OPENAI_API_KEY',
            apiKey: FAKE_PROVIDER_KEY,
            models: [{ id: 'gpt-4o', inputTypes: ['text'] }],
          },
        ],
        customProviders: [],
      },
      FAKE_DEEPSEEK,
    );

    const creds = readFileSync(join(homeDir, '.credentials.yaml'), 'utf8');
    expect(creds).toContain('DEEPSEEK_API_KEY:');
    expect(creds).toContain(FAKE_DEEPSEEK);
    expect(creds).toContain('OPENAI_API_KEY:');
    expect(creds).toContain(FAKE_PROVIDER_KEY);
    expect(creds).toContain('ENTERPRISE_KB: kb-tok');

    const patch = readFileSync(join(homeDir, 'profiles', 'web', 'cordis.patch.yml'), 'utf8');
    expect(patch).not.toContain(FAKE_DEEPSEEK);
    expect(patch).not.toContain(FAKE_PROVIDER_KEY);
    expect(patch).toContain('apiKeyEnv: OPENAI_API_KEY');

    const snapshot = readFileSync(join(homeDir, 'enterprise-model-snapshot.yaml'), 'utf8');
    expect(snapshot).not.toContain(FAKE_DEEPSEEK);
    expect(snapshot).not.toContain(FAKE_PROVIDER_KEY);
  });

  it('deepseekApiKey 为 null 时删除已有 DEEPSEEK_API_KEY', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'cloud-home-'));
    cleanups.push(homeDir);
    writeFileSync(
      join(homeDir, '.credentials.yaml'),
      `version: 1\nrecords: {}\nrefs:\n  DEEPSEEK_API_KEY: ${FAKE_DEEPSEEK}\n  ENTERPRISE_KB: old-kb\n`,
    );

    await materializeWithModelPayload(
      homeDir,
      { catalogProviders: [], customProviders: [] },
      null,
      { enterpriseKb: 'kb-tok' },
    );

    const creds = readFileSync(join(homeDir, '.credentials.yaml'), 'utf8');
    expect(creds).not.toContain('DEEPSEEK_API_KEY');
    expect(creds).not.toContain(FAKE_DEEPSEEK);
    expect(creds).toContain('ENTERPRISE_KB: kb-tok');
  });
});
