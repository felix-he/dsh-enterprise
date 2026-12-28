import { describe, expect, it } from 'vitest';
import {
  CLOUD_HOME_CONTAINER_PATH,
  CLOUD_HOME_ENT_DIR_CONTAINER_PATH,
  CLOUD_RUNTIME_CONTAINER_PATH,
  buildContainerRunPlan,
  buildWebEntryCommand,
  dockerRunArgs,
} from '../../src/container/docker-spec.js';
import { cloudContainerName } from '../../src/homes/username-safety.js';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE } from '../../src/config.js';

describe('docker run plan', () => {
  it('只挂该账号 home 与云运行时，环境变量含 DSH_HOME 与 DSH_ENT_DIR，且不带 restart always', () => {
    const plan = buildContainerRunPlan({
      containerName: cloudContainerName('alice'),
      image: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
      homeHostPath: '/data/homes/alice',
      dshRuntimeHostPath: '/data/runtime',
      publishHost: '10.0.0.5',
      port: 18080,
    });
    expect(plan.env).toEqual({
      DSH_HOME: CLOUD_HOME_CONTAINER_PATH,
      DSH_ENT_DIR: CLOUD_HOME_ENT_DIR_CONTAINER_PATH,
      CI: 'true',
    });
    expect(plan.mounts).toHaveLength(2);
    expect(plan.mounts[0]?.containerPath).toBe(CLOUD_HOME_CONTAINER_PATH);
    expect(plan.mounts[1]?.containerPath).toBe(CLOUD_RUNTIME_CONTAINER_PATH);
    expect(plan.mounts[0]?.readonly).toBe(false);
    expect(plan.mounts[1]?.readonly).toBe(true);
    expect(plan.capAdd).toContain('NET_ADMIN');
    expect(plan.restartPolicy).toBe('no');
    expect(plan.containerName).not.toContain('alice');
    const args = dockerRunArgs(plan);
    expect(args).toContain('--restart');
    expect(args).toContain('no');
    expect(args).not.toContain('always');
    expect(args).toContain('--cap-add');
    expect(args).toContain('NET_ADMIN');
    expect(args).toContain('CI=true');
    expect(args).not.toContain('npm_config_frozen_lockfile=false');
    expect(args.filter((a) => a === '--mount')).toHaveLength(2);
    expect(args).not.toContain('-v');
    expect(args.some((a) => a.includes('type=bind') && a.includes('readonly'))).toBe(true);
    expect(args.some((a) => a.includes('10.0.0.5:18080:18080'))).toBe(true);
    const otherHome = args.find((a) => a.includes('homes/bob'));
    expect(otherHome).toBeUndefined();
    expect(args).not.toContain('--platform');
    expect(args).not.toContain('--network');
    expect(args).not.toContain('--add-host');
    expect(args).toContain('-t');
    expect(args).toContain('sh');
    expect(args).not.toContain('cmd');
    expect(plan.entryCommand).not.toContain('--trusted-host');
    expect(plan.entryCommand).not.toContain('127.0.0.1');
  });
});

describe('buildWebEntryCommand', () => {
  const profilePkg = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/package.json`;
  const profilePkgLock = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/package.json.lock`;
  const profilePluginRunJson = `${CLOUD_HOME_CONTAINER_PATH}/profiles/web/.plugin-manager/run.json`;
  const profileInstallRm = `rm -f ${profilePkgLock} ${profilePluginRunJson}`;
  const installSnippet = `if [ -f ${profilePkg} ]; then ${profileInstallRm}; HOME=/root node`;

  it('找不到非回环 IPv4 时以非零退出，不写 127.0.0.1 回落', () => {
    const cmd = buildWebEntryCommand(18080);
    expect(cmd).toContain('exit 1');
    expect(cmd).not.toContain('127.0.0.1');
    expect(cmd).toContain('node');
    expect(cmd).toContain('--profile web');
    expect(cmd).toContain('--no-open');
    expect(cmd).toContain(`chmod 600 ${CLOUD_HOME_CONTAINER_PATH}/.credentials.yaml`);
    expect(cmd).toContain('setpriv --reuid="$home_uid"');
    expect(cmd).toContain(`export HOME=${CLOUD_HOME_CONTAINER_PATH}`);
    expect(cmd).not.toContain('--trusted-host');
    expect(buildWebEntryCommand(18080, undefined, null)).toBe(cmd);
    expect(buildWebEntryCommand(18080, undefined, '')).toBe(cmd);
  });

  it('物化 profile package.json 存在时先以 root 安装 web profile，失败 exit 1，且在 export HOME 之前、不带 --trusted-host', () => {
    const bin = `${CLOUD_RUNTIME_CONTAINER_PATH}/node_modules/@deepseek-ai/dsh/lib/bin.js`;
    const cmd = buildWebEntryCommand(18080);
    expect(cmd).toContain(installSnippet);
    expect(cmd).toContain(`plugin --profile web install --no-frozen-lockfile || exit 1`);
    const chownHomeSnippet = `if [ "$home_uid" != 0 ]; then chown -R "$home_uid:$home_gid" ${CLOUD_HOME_CONTAINER_PATH} || exit 1; fi`;
    expect(cmd).toContain(chownHomeSnippet);
    const exportIdx = cmd.indexOf(`export HOME=${CLOUD_HOME_CONTAINER_PATH}`);
    const pluginInstallIdx = cmd.indexOf(
      `plugin --profile web install --no-frozen-lockfile || exit 1`,
    );
    const chownHomeIdx = cmd.indexOf(`chown -R "$home_uid:$home_gid"`);
    expect(chownHomeIdx).toBeGreaterThan(pluginInstallIdx);
    expect(exportIdx).toBeGreaterThan(chownHomeIdx);
    const installIdx = cmd.indexOf(installSnippet);
    expect(installIdx).toBeGreaterThan(-1);
    expect(exportIdx).toBeGreaterThan(installIdx);
    const installBlock = cmd.slice(installIdx, exportIdx);
    expect(installBlock).not.toContain('--trusted-host');
    expect(installBlock).not.toMatch(/plugin --profile web install --no-frozen-lockfile.*--host/);
    expect(installBlock).not.toMatch(/plugin --profile web install --no-frozen-lockfile.*--port/);
    expect(cmd).toContain(
      `HOME=/root node '${bin}' plugin --profile web install --no-frozen-lockfile`,
    );
    expect(cmd).toContain(profileInstallRm);
    expect(cmd).toContain(profilePluginRunJson);
    const rmIdx = cmd.indexOf(profileInstallRm);
    const pluginIdx = cmd.indexOf('plugin --profile web install --no-frozen-lockfile');
    expect(rmIdx).toBeGreaterThan(-1);
    expect(pluginIdx).toBeGreaterThan(rmIdx);
    expect(cmd).not.toContain(`rm -f ${profilePkg};`);
    expect(cmd).not.toContain('pnpm-lock.yaml');
    expect(cmd).not.toContain('.plugin-manager/logs');
    expect(cmd.split('rm -f').length - 1).toBe(1);
  });

  it('单引号权威按 shell 单引号转义后追加到两条 node 启动', () => {
    const cmd = buildWebEntryCommand(18080, undefined, "o'brien:18080");
    const flag = "--trusted-host 'o'\\''brien:18080'";
    expect(cmd.split(flag)).toHaveLength(3);
    expect(cmd.split(`--port 18080 ${flag}`)).toHaveLength(3);
    expect(cmd).toContain('--host "$ip"');
    expect(cmd.split('--trusted-host')).toHaveLength(3);
  });
});

describe('CLOUD_HOME_DOCKER_NETWORK', () => {
  const base = {
    containerName: cloudContainerName('alice'),
    image: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    homeHostPath: '/data/homes/alice',
    dshRuntimeHostPath: '/data/runtime',
    publishHost: '10.0.0.5',
    port: 18080,
  };

  it('有值时在镜像名之前追加 --network', () => {
    const plan = buildContainerRunPlan({
      ...base,
      dockerNetwork: 'dsh-enterprise_default',
    });
    const args = dockerRunArgs(plan);
    const netIdx = args.indexOf('--network');
    const imageIdx = args.indexOf(DEFAULT_CLOUD_HOME_DOCKER_IMAGE);
    expect(netIdx).toBeGreaterThan(-1);
    expect(args[netIdx + 1]).toBe('dsh-enterprise_default');
    expect(netIdx).toBeLessThan(imageIdx);
    expect(args).not.toContain('--add-host');
  });

  it('本机回环时在镜像名之前追加 host.docker.internal 网关', () => {
    const plan = buildContainerRunPlan({ ...base, hostGateway: true });
    const args = dockerRunArgs(plan);
    const addHost = args.indexOf('--add-host');
    const imageIdx = args.indexOf(DEFAULT_CLOUD_HOME_DOCKER_IMAGE);
    expect(args[addHost + 1]).toBe('host.docker.internal:host-gateway');
    expect(addHost).toBeGreaterThan(-1);
    expect(addHost).toBeLessThan(imageIdx);
    expect(args).not.toContain('--network');
  });
});

describe('浏览器访问权威', () => {
  const base = {
    containerName: cloudContainerName('alice'),
    image: DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
    homeHostPath: '/data/homes/alice',
    dshRuntimeHostPath: '/data/runtime',
    publishHost: '10.0.0.5',
    port: 18080,
  };

  it('把浏览器主机和端口交给官方 --trusted-host，监听仍用容器地址', () => {
    const cmd = buildContainerRunPlan({ ...base, browserHost: '192.168.0.36' }).entryCommand;
    const flag = "--trusted-host '192.168.0.36:18080'";
    expect(cmd.split(`--port 18080 ${flag}`)).toHaveLength(3);
    expect(cmd).toContain('--host "$ip"');
    expect(cmd.split('--host "$ip"')).toHaveLength(3);
    expect(cmd).not.toContain('0.0.0.0');
    expect(cmd).not.toContain('127.0.0.1');
    expect(cmd.split(flag).join('')).not.toContain('192.168.0.36');
    expect(cmd).toContain('exit 1');
    expect(cmd).toContain('setpriv --reuid="$home_uid"');
    expect(cmd).toContain(`chmod 600 ${CLOUD_HOME_CONTAINER_PATH}/.credentials.yaml`);
  });

  it('空 browserHost 与 0.0.0.0 不追加 --trusted-host', () => {
    for (const browserHost of [null, undefined, '', '   ', '0.0.0.0'] as const) {
      const cmd = buildContainerRunPlan({ ...base, browserHost }).entryCommand;
      expect(cmd).not.toContain('--trusted-host');
      expect(cmd).not.toContain('127.0.0.1');
      expect(cmd).toContain('--host "$ip"');
    }
  });

  it('shell 元字符、空白或已带端口的 browserHost 直接拒绝，不生成命令', () => {
    const rejected = [
      '192.168.0.36;touch',
      '192.168.0.36 evil',
      '192.168.0.36:18080',
      'fe80::1',
      '192.168.0.36/admin',
      String.raw`192.168.0.36\share`,
      "192.168.0.36'",
      '192.168.0.36"',
      '192.168.0.36$HOME',
      '192.168.0.36`id`',
    ];
    for (const browserHost of rejected) {
      let command: string | undefined;
      expect(() => {
        command = buildContainerRunPlan({ ...base, browserHost }).entryCommand;
      }).toThrow('invalid_browser_host');
      expect(command).toBeUndefined();
    }
  });
});
