/**
 * @file 浮层焦点交还
 * @desc 受控打开的 Dialog / Sheet / AlertDialog 没有 Trigger。Radix 关闭时会 preventDefault，
 *   然后只聚焦内部 triggerRef；ref 为空时焦点落到 body。
 *   打开时记下当时的 document.activeElement，关闭时先交还它，且不 preventDefault，
 *   以便已挂 Trigger 时 Radix 仍聚焦 triggerRef（§8.5）。
 * @author felix
 */
import type { RefObject } from 'react';

type AutoFocusHandler = (event: Event) => void;

/** 在 Radix 把焦点移进浮层之前调用 */
export function captureOpener(opener: RefObject<HTMLElement | null>): AutoFocusHandler {
  return () => {
    const current = document.activeElement;
    opener.current = current instanceof HTMLElement && current !== document.body ? current : null;
  };
}

/** 在调用方自己的 onCloseAutoFocus 之后调用；已 preventDefault 时不改焦点 */
export function focusOpener(opener: RefObject<HTMLElement | null>): AutoFocusHandler {
  return (event) => {
    const target = opener.current;
    opener.current = null;
    if (event.defaultPrevented || !target?.isConnected) return;
    target.focus();
  };
}
