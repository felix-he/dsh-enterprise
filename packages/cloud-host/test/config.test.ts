import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CLOUD_HOME_DOCKER_IMAGE, loadCloudHostConfig } from '../src/config.js';

describe('loadCloudHostConfig', () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
  });

  it('命令面默认只听回环；可改为局域网地址', () => {
    process.env.CLOUD_HOST_TOKEN = 't';
    delete process.env.CLOUD_HOST_LISTEN_HOST;
    delete process.env.CLOUD_HOST_DATA_DIR;
    const config = loadCloudHostConfig();
    expect(config.listenHost).toBe('127.0.0.1');
    expect(config.dataDir.replaceAll('\\', '/')).toMatch(/\/data\/cloud-host$/);
    expect(config.homesDir.replaceAll('\\', '/')).toMatch(/\/data\/cloud-host\/homes$/);
    expect(config.runtimeDir.replaceAll('\\', '/')).toMatch(/\/data\/cloud-host\/runtime$/);
    expect(config.dockerImage).toBe(DEFAULT_CLOUD_HOME_DOCKER_IMAGE);

    process.env.CLOUD_HOST_LISTEN_HOST = '0.0.0.0';
    expect(loadCloudHostConfig().listenHost).toBe('0.0.0.0');
    process.env.CLOUD_HOST_LISTEN_HOST = 'http://10.0.0.5';
    expect(() => loadCloudHostConfig()).toThrow(/CLOUD_HOST_LISTEN_HOST/);
  });

  it('CLOUD_HOME_DOCKER_NETWORK 空则 null；有值则原样', () => {
    process.env.CLOUD_HOST_TOKEN = 't';
    delete process.env.CLOUD_HOME_DOCKER_NETWORK;
    expect(loadCloudHostConfig().cloudHomeDockerNetwork).toBeNull();
    process.env.CLOUD_HOME_DOCKER_NETWORK = '  dsh-enterprise_default  ';
    expect(loadCloudHostConfig().cloudHomeDockerNetwork).toBe('dsh-enterprise_default');
  });
});
