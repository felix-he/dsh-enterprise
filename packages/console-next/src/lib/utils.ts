/**
 * @file 类名合并
 * @desc shadcn 约定的 cn()：clsx 拼接 + tailwind-merge 消解冲突。tailwind-merge 须登记 globals.css 的
 *   自定义字号（meta / title / page / metric），否则 text-metric 会被当成文字色，与 text-danger 等色类合并时被丢弃
 * @author TraeCode
 */
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['meta', 'title', 'page', 'metric'] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
