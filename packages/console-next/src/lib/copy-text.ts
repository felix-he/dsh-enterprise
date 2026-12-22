/**
 * @file 剪贴板纯文本写入
 * @desc 安全上下文且 Clipboard.writeText 可用时只走 writeText，失败不再回退。
 *       否则在调用栈上同步 execCommand；textarea 挂到焦点所在 dialog/alertdialog，否则挂 body；结束后还回焦点与选区。
 * @author TraeCode
 */

function copyMountParent(activeElement: Element | null): ParentNode {
  if (activeElement && 'closest' in activeElement && typeof activeElement.closest === 'function') {
    const dialog = activeElement.closest('[role="dialog"], [role="alertdialog"]');
    if (dialog) {
      return dialog;
    }
  }
  return document.body;
}

function restoreFocusAndSelection(
  activeElement: Element | null,
  selection: Selection | null,
  savedRange: Range | null,
): void {
  if (activeElement instanceof HTMLElement && typeof activeElement.focus === 'function') {
    activeElement.focus();
  }
  if (selection && savedRange) {
    selection.removeAllRanges();
    selection.addRange(savedRange);
  }
}

function copyWithExecCommand(text: string): void {
  const activeElement = document.activeElement;
  const selection = window.getSelection();
  const savedRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '2em';
  textarea.style.height = '2em';
  textarea.style.padding = '0';
  textarea.style.border = 'none';
  textarea.style.outline = 'none';
  textarea.style.boxShadow = 'none';
  textarea.style.background = 'transparent';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  copyMountParent(activeElement).appendChild(textarea);
  textarea.focus();
  textarea.select();

  let ok: boolean;
  try {
    ok = document.execCommand('copy');
  } catch (err) {
    textarea.remove();
    restoreFocusAndSelection(activeElement, selection, savedRange);
    throw err;
  }

  textarea.remove();
  restoreFocusAndSelection(activeElement, selection, savedRange);

  if (!ok) {
    throw new Error('execCommand copy returned false');
  }
}

export function copyText(text: string): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator.clipboard?.writeText === 'function'
  ) {
    try {
      return navigator.clipboard.writeText(text);
    } catch (err) {
      return Promise.reject(err);
    }
  }
  try {
    copyWithExecCommand(text);
    return Promise.resolve();
  } catch (err) {
    return Promise.reject(err);
  }
}
