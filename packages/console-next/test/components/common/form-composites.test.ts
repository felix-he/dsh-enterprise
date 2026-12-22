/**
 * @file 表单公共层组合件单测
 * @desc 覆盖 B3 验收：BulkBar 选中 0 条不渲染可见条、live region 常驻；Timeline events / steps；
 *   CheckList 受控勾选清单；ActionErrorAlert 按 §8.4 呈现 403/404/422
 * @author TraeCode
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BulkBar } from '../../../src/components/common/BulkBar';
import { CheckList } from '../../../src/components/common/CheckList';
import { ActionErrorAlert } from '../../../src/components/common/FormDialog';
import { Timeline } from '../../../src/components/common/Timeline';
import { ACTION_ERROR_TEXT, type ActionError } from '../../../src/lib/action-error';

function html(node: Parameters<typeof createElement>[0], props: object, ...children: never[]) {
  return renderToStaticMarkup(createElement(node, props, ...children));
}

describe('BulkBar', () => {
  it('选中 0 条不渲染可见条，live region 仍挂载', () => {
    const markup = html(BulkBar, { count: 0, children: createElement('button', null, '下线') });
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain('已选');
    expect(markup).not.toContain('下线');
  });

  it('选中后显示「已选 N 项」并播报「已选择 N 条」', () => {
    const markup = html(BulkBar, { count: 3, children: createElement('button', null, '下线') });
    expect(markup).toContain('已选');
    expect(markup).toContain('3');
    expect(markup).toContain('项');
    expect(markup).toContain('已选择 3 条');
    expect(markup).toContain('下线');
  });
});

describe('Timeline', () => {
  it('events 变体用左边框连接线', () => {
    const markup = html(Timeline, {
      items: [{ key: 'v1', title: '1.0.0', meta: '已发布', tone: 'ok', mono: true }],
    });
    expect(markup.startsWith('<ol')).toBe(true);
    expect(markup).toContain('1.0.0');
    expect(markup).toContain('已发布');
    expect(markup).toContain('border-l');
  });

  it('steps 变体带读屏状态词', () => {
    const markup = html(Timeline, {
      variant: 'steps',
      items: [
        { key: 'scan', title: '红线扫描', state: 'done' },
        { key: 'review', title: '审核', state: 'active' },
        { key: 'publish', title: '上架', state: 'pending' },
      ],
    });
    expect(markup).toContain('已完成');
    expect(markup).toContain('进行中');
    expect(markup).toContain('未开始');
    expect(markup).toContain('红线扫描');
  });
});

describe('CheckList', () => {
  it('渲染勾选行且不含内层滚动区', () => {
    const markup = html(CheckList, {
      'aria-label': '授权账号',
      items: [
        { id: 'a1', title: '张三', meta: 'admin' },
        { id: 'a2', title: '李四', meta: 'user', disabled: true },
      ],
      value: ['a1'],
      onChange: () => undefined,
    });
    expect(markup).toContain('授权账号');
    expect(markup).toContain('张三');
    expect(markup).toContain('李四');
    expect(markup).not.toContain('overflow-y-auto');
    expect(markup).not.toContain('overflow-y-scroll');
  });
});

describe('ActionErrorAlert', () => {
  const base: ActionError = { kind: 'failed', message: '', reason: null, violations: [] };

  it('403 展示固定文案且无刷新', () => {
    const markup = html(ActionErrorAlert, {
      error: { ...base, kind: 'forbidden', message: ACTION_ERROR_TEXT.forbidden },
      onRefresh: () => undefined,
    });
    expect(markup).toContain('当前账号无权执行该操作');
    expect(markup).not.toContain('刷新');
  });

  it('404 提供刷新按钮', () => {
    const markup = html(ActionErrorAlert, {
      error: { ...base, kind: 'gone', message: ACTION_ERROR_TEXT.gone },
      onRefresh: () => undefined,
    });
    expect(markup).toContain('对象已不存在，请刷新列表');
    expect(markup).toContain('刷新');
  });

  it('422 逐条列出违例', () => {
    const markup = html(ActionErrorAlert, {
      error: {
        kind: 'invalid',
        message: '红线扫描未通过',
        reason: null,
        violations: [{ path: 'sessions', rule: '运行时状态目录（顶层）' }],
      },
    });
    expect(markup).toContain('红线扫描未通过');
    expect(markup).toContain('运行时状态目录（顶层）');
    expect(markup).toContain('sessions');
  });
});
