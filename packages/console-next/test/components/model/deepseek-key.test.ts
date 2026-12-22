/**
 * @file 模型页 DeepSeek 密钥展示单测
 * @desc 静态契约：已保存不回显明文；清除动作为独立 DELETE 封装。
 * @author felix-he
 */
import { createElement } from 'react';
import { useForm } from 'react-hook-form';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { DeepSeekKeyEditor } from '../../../src/components/model/DeepSeekKeyCard';
import { TooltipProvider } from '../../../src/components/ui/tooltip';
import type { DeepseekApiKeyFormValues } from '../../../src/lib/deepseek-api-key-form';

function editorMarkup(saved: boolean) {
  function Harness() {
    const form = useForm<DeepseekApiKeyFormValues>({ defaultValues: { deepseekApiKey: '' } });
    return createElement(
      TooltipProvider,
      null,
      createElement(DeepSeekKeyEditor, {
        saved,
        submitting: false,
        showPassword: false,
        form,
        saveError: null,
        onTogglePassword: () => undefined,
        onSubmit: () => undefined,
        onRequestClear: () => undefined,
      }),
    );
  }
  return renderToStaticMarkup(createElement(Harness));
}

describe('DeepSeekKeyEditor', () => {
  it('已保存显示徽标且输入框不含密钥 value', () => {
    const markup = editorMarkup(true);
    expect(markup).toContain('已保存');
    expect(markup).toContain('留空表示不修改已保存密钥');
    expect(markup).not.toMatch(/value="sk-/);
  });

  it('未保存不含已保存徽标', () => {
    const markup = editorMarkup(false);
    expect(markup).not.toContain('>已保存<');
    expect(markup).toContain('请输入 DeepSeek API 密钥');
  });
});

describe('clearDeepseekApiKey', () => {
  it('清除走 DELETE 路径', async () => {
    const { clearDeepseekApiKey } = await import('../../../src/contracts/model-profile');
    const apiSpy = vi
      .spyOn(await import('../../../src/api'), 'api')
      .mockResolvedValue({ saved: false });
    await clearDeepseekApiKey();
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/model-profile/deepseek-api-key', {
      method: 'DELETE',
    });
    apiSpy.mockRestore();
  });
});
