/**
 * @file 浮层内容保留
 * @desc Sheet / AlertDialog 以「对象非空」表达打开：open 跟随实时值，内容用本 hook 的返回值渲染。
 *   关闭时实时值先变 null，退场动画期间仍渲染最后一次非空值，标题与正文不会先被清空。
 *   value 须为稳定引用（state 或 useMemo 产物），否则每次渲染都会触发一次保留更新。
 * @author TraeCode
 */
import { useState } from 'react';

export function useRetainedValue<T>(value: T | null): T | null {
  const [retained, setRetained] = useState<T | null>(value);
  if (value !== null && value !== retained) setRetained(value);
  return value ?? retained;
}
