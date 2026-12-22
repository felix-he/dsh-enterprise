/**
 * @file 专家授权清单与提交契约
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

import { PresetAccessEditor } from '../../../src/components/presets/PresetAccessEditor';
import { PRESET_GRANT_SUBMIT_LABEL } from '../../../src/components/presets/PresetGrantSheet';
import { FormField, FormItem } from '../../../src/components/ui/form';

const author = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const disabled = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function renderEditor(
  props: Omit<Parameters<typeof PresetAccessEditor>[0], 'value' | 'onChange'> & {
    value?: string[];
  },
) {
  function Harness() {
    const form = useForm({ defaultValues: { accountIds: props.value ?? [] } });
    return createElement(
      FormProvider,
      { ...form },
      createElement(FormField, {
        control: form.control,
        name: 'accountIds',
        render: ({ field }: { field: { value: string[]; onChange: (v: string[]) => void } }) =>
          createElement(
            FormItem,
            null,
            createElement(PresetAccessEditor, {
              accounts: props.accounts,
              authorId: props.authorId,
              value: field.value,
              onChange: field.onChange,
            }),
          ),
      }),
    );
  }
  return renderToStaticMarkup(createElement(Harness));
}

describe('PresetAccessEditor', () => {
  it('标出作者，并允许授权列表为空', () => {
    const markup = renderEditor({
      accounts: [
        {
          id: author,
          username: 'author',
          displayName: '作者甲',
          role: 'admin',
          disabled: false,
          createdAt: '2020-01-01T00:00:00.000Z',
        },
        {
          id: other,
          username: 'other',
          displayName: null,
          role: 'user',
          disabled: false,
          createdAt: '2020-01-01T00:00:00.000Z',
        },
      ],
      authorId: author,
      value: [],
    });
    expect(markup).toContain('作者甲');
    expect(markup).toContain('作者');
    expect(markup).toContain('other');
    expect(markup).toContain('已选 0');
    expect(markup).not.toContain('保存授权');
  });

  it('禁用账号复选框不可改，已勾选仍保留在名单语义上', () => {
    const markup = renderEditor({
      accounts: [
        {
          id: disabled,
          username: 'off',
          displayName: '停用账号',
          role: 'user',
          disabled: true,
          createdAt: '2020-01-01T00:00:00.000Z',
        },
      ],
      authorId: null,
      value: [disabled],
    });
    expect(markup).toContain('已禁用 · 重新启用后授权仍然有效');
    expect(markup).toContain('data-state="checked"');
    expect(markup).toMatch(/disabled(?:\s|>|=)/);
  });
});

describe('PresetGrantSheet', () => {
  it('提交只走 FormDialog 主按钮文案', () => {
    expect(PRESET_GRANT_SUBMIT_LABEL).toBe('保存授权');
  });
});

describe('putPresetGrants', () => {
  it('保存走管理员 PUT，账号列表原样提交', async () => {
    const { putPresetGrants } = await import('../../../src/contracts/catalog');
    const apiSpy = vi.spyOn(await import('../../../src/api'), 'api').mockResolvedValue({
      authorId: author,
      accountIds: [other],
    });
    await putPresetGrants('expert-a', [other]);
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/presets/expert-a/grants', {
      method: 'PUT',
      body: { accountIds: [other] },
    });
    apiSpy.mockRestore();
  });

  it('允许空账号列表', async () => {
    const { putPresetGrants } = await import('../../../src/contracts/catalog');
    const apiSpy = vi.spyOn(await import('../../../src/api'), 'api').mockResolvedValue({
      authorId: author,
      accountIds: [],
    });
    await putPresetGrants('expert-a', []);
    expect(apiSpy).toHaveBeenCalledWith('/api/admin/presets/expert-a/grants', {
      method: 'PUT',
      body: { accountIds: [] },
    });
    apiSpy.mockRestore();
  });
});
