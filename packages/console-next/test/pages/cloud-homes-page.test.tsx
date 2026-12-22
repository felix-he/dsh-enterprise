/**
 * @file 云端页渲染
 * @desc 页头不含 PageHeader 功能说明 desc 段落。
 * @author felix-he
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useRemoteData', () => ({
  useRemoteData: () => ({
    data: undefined,
    status: 'loading',
    refreshing: false,
    refreshFailures: 0,
    reload: () => undefined,
    forcedEmpty: false,
  }),
}));

import { CloudHomes } from '../../src/pages/CloudHomes';

describe('CloudHomes 页头', () => {
  it('不传页面功能说明 desc', () => {
    const html = renderToStaticMarkup(<CloudHomes />);
    expect(html).toContain('云端服务');
    expect(html).not.toContain('生产环境');
    expect(html).not.toContain('max-w-[760px]');
  });
});
