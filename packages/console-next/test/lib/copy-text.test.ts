/**
 * @file 剪贴板纯文本写入单测
 * @desc 覆盖安全上下文 writeText、失败不回退、非安全上下文 execCommand 与焦点/选区还原
 * @author TraeCode
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText } from '../../src/lib/copy-text';

class MockHtmlElement {
  focus = vi.fn();
  closest?: (selector: string) => unknown;
}

type HarnessOptions = {
  isSecureContext: boolean;
  hasWriteText: boolean;
  execReturns?: boolean;
  writeTextImpl?: (text: string) => Promise<void> | void;
  mountInDialog?: boolean;
};

function installHarness(options: HarnessOptions) {
  const writeText = vi.fn(
    options.writeTextImpl ??
      (async () => {
        return undefined;
      }),
  );
  const execCommand = vi.fn(() => options.execReturns ?? true);
  const focusEl = new MockHtmlElement();
  const dialogChildren = new Set<unknown>();
  const dialog = {
    appendChild: vi.fn((node: unknown) => {
      dialogChildren.add(node);
    }),
  };
  if (options.mountInDialog) {
    focusEl.closest = vi.fn((selector: string) => {
      if (selector.includes('dialog')) {
        return dialog;
      }
      return null;
    });
  }
  const textareas: Array<{
    value: string;
    style: Record<string, string>;
    setAttribute: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  }> = [];
  const bodyChildren = new Set<unknown>();

  const savedRange = { marker: 'saved-range' };
  const cloneRange = vi.fn(() => savedRange);
  const addRange = vi.fn();
  const removeAllRanges = vi.fn();
  const selection = {
    rangeCount: 1,
    getRangeAt: vi.fn(() => ({ cloneRange })),
    removeAllRanges,
    addRange,
  };

  const createElement = vi.fn((tag: string) => {
    if (tag !== 'textarea') {
      throw new Error(`unexpected element: ${tag}`);
    }
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      remove: vi.fn(() => {
        bodyChildren.delete(textarea);
        dialogChildren.delete(textarea);
      }),
    };
    textareas.push(textarea);
    return textarea;
  });

  const body = {
    appendChild: vi.fn((node: unknown) => {
      bodyChildren.add(node);
    }),
  };

  vi.stubGlobal('HTMLElement', MockHtmlElement);
  vi.stubGlobal('document', {
    activeElement: focusEl,
    body,
    createElement,
    execCommand,
  });
  vi.stubGlobal('window', {
    isSecureContext: options.isSecureContext,
    getSelection: () => selection,
  });
  if (options.hasWriteText) {
    vi.stubGlobal('navigator', { clipboard: { writeText } });
  } else {
    vi.stubGlobal('navigator', {});
  }

  return {
    writeText,
    execCommand,
    focusEl,
    textareas,
    bodyChildren,
    dialog,
    dialogChildren,
    addRange,
    removeAllRanges,
    savedRange,
  };
}

describe('copyText', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('安全上下文且 writeText 可用：只调用 writeText 并传入完整字符串', async () => {
    const harness = installHarness({ isSecureContext: true, hasWriteText: true });
    const payload = 'http://192.168.0.36:3000/d/sha256/abc';
    await copyText(payload);
    expect(harness.writeText).toHaveBeenCalledOnce();
    expect(harness.writeText).toHaveBeenCalledWith(payload);
    expect(harness.execCommand).not.toHaveBeenCalled();
  });

  it('writeText reject 时 copyText reject，且不调用 execCommand', async () => {
    const err = new Error('clipboard denied');
    const harness = installHarness({
      isSecureContext: true,
      hasWriteText: true,
      writeTextImpl: async () => {
        throw err;
      },
    });
    await expect(copyText('x')).rejects.toBe(err);
    expect(harness.execCommand).not.toHaveBeenCalled();
  });

  it('非安全上下文：不走 writeText，同步 execCommand，还回焦点与选区', async () => {
    const harness = installHarness({ isSecureContext: false, hasWriteText: true });
    const payload = 'full-plain-text-value';
    const pending = copyText(payload);
    expect(harness.execCommand).toHaveBeenCalledOnce();
    await pending;
    expect(harness.writeText).not.toHaveBeenCalled();
    expect(harness.execCommand).toHaveBeenCalledOnce();
    expect(harness.execCommand).toHaveBeenCalledWith('copy');
    expect(harness.textareas).toHaveLength(1);
    expect(harness.textareas[0].value).toBe(payload);
    expect(harness.bodyChildren.size).toBe(0);
    expect(harness.focusEl.focus).toHaveBeenCalled();
    expect(harness.removeAllRanges).toHaveBeenCalled();
    expect(harness.addRange).toHaveBeenCalledWith(harness.savedRange);
  });

  it('execCommand 返回 false：copyText reject，仍移除 textarea 并还回焦点', async () => {
    const harness = installHarness({
      isSecureContext: false,
      hasWriteText: false,
      execReturns: false,
    });
    await expect(copyText('y')).rejects.toThrow('execCommand copy returned false');
    expect(harness.bodyChildren.size).toBe(0);
    expect(harness.focusEl.focus).toHaveBeenCalled();
  });

  it('安全上下文但无 writeText：走 execCommand', async () => {
    const harness = installHarness({ isSecureContext: true, hasWriteText: false });
    await copyText('z');
    expect(harness.execCommand).toHaveBeenCalledWith('copy');
    expect(harness.textareas[0]?.value).toBe('z');
  });

  it('非安全上下文且焦点在弹层内：textarea 挂到 role=dialog，不挂 body', async () => {
    const harness = installHarness({
      isSecureContext: false,
      hasWriteText: false,
      mountInDialog: true,
    });
    await copyText('in-dialog');
    expect(harness.dialog.appendChild).toHaveBeenCalledOnce();
    expect(harness.bodyChildren.size).toBe(0);
    expect(harness.dialogChildren.size).toBe(0);
    expect(harness.textareas[0]?.value).toBe('in-dialog');
  });

  it('writeText 同步抛错：返回 rejected Promise，不回退 execCommand', async () => {
    const syncErr = new Error('sync clipboard throw');
    const harness = installHarness({
      isSecureContext: true,
      hasWriteText: true,
      writeTextImpl: () => {
        throw syncErr;
      },
    });
    const pending = copyText('x');
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toBe(syncErr);
    expect(harness.execCommand).not.toHaveBeenCalled();
  });
});
