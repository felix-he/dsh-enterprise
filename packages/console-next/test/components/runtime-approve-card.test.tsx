/**
 * @file 云端运行时验收状态卡
 * @desc 验证管理员能区分通过验收的版本与失败原因。
 * @author Codex
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RuntimeApproveCard } from '../../src/components/cloud-homes/RuntimeApproveCard';

describe('RuntimeApproveCard', () => {
  it('标出通过验收的版本供管理员切换', () => {
    const html = renderToStaticMarkup(
      <RuntimeApproveCard
        approved="0.2.2-rc.5"
        preparations={[
          { desktopVersion: '0.3.0-rc.3', status: 'ready' },
          { desktopVersion: '0.2.2-rc.5', status: 'ready' },
        ]}
        preparationStatus="ready"
        status="ready"
        refreshing={false}
        onRefresh={() => undefined}
        onPreparationRetry={() => undefined}
        onDone={() => undefined}
      />,
    );
    expect(html).toContain('0.3.0-rc.3');
    expect(html).toContain('当前版本');
    expect(html).toContain('切换到已验收版本');
    expect(html).toContain('发布版本');
    expect(html).toContain('可切换');
  });

  it('显示云端验收失败步骤和重试操作', () => {
    const html = renderToStaticMarkup(
      <RuntimeApproveCard
        approved="0.2.2-rc.5"
        preparations={[
          { desktopVersion: '0.3.0-rc.3', status: 'failed', error: 'probe_web_failed' },
        ]}
        preparationStatus="ready"
        status="ready"
        refreshing={false}
        onRefresh={() => undefined}
        onPreparationRetry={() => undefined}
        onDone={() => undefined}
      />,
    );
    expect(html).toContain('Web 启动或登录入口验证失败');
    expect(html).toContain('重试');
  });
});
