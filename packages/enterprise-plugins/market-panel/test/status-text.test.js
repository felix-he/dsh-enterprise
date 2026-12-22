/**
 * @file 三态安装状态文案契约
 * @desc 与 plugin_market 工具 render 逐字一致。浏览卡片和详情弹层共用这一处，
 *   改文案会同时改两面，本测试拦住无意的措辞漂移。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import { statusText } from '../src/status-text.js';

describe('statusText', () => {
  it('未安装', () => {
    expect(statusText({ installed: false, latestVersion: '1.0.0' })).toBe('未安装');
  });

  it('已安装同版', () => {
    expect(statusText({ installed: true, installedVersion: '1.2.0', latestVersion: '1.2.0' })).toBe(
      '已安装 v1.2.0',
    );
  });

  it('可升级', () => {
    expect(
      statusText({
        installed: true,
        upgradable: true,
        installedVersion: '1.1.0',
        latestVersion: '1.3.0',
      }),
    ).toBe('已安装 v1.1.0 / 最新 v1.3.0 可升级');
  });

  it('本机更新', () => {
    expect(
      statusText({
        installed: true,
        localAhead: true,
        installedVersion: '0.5.56',
        latestVersion: '0.5.45',
      }),
    ).toBe('已安装 v0.5.56 / 收录 v0.5.45，本机更新');
  });
});
