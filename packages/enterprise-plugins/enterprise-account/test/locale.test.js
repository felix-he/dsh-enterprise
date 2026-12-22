/**
 * @file enterprise-account locale 双语键面结构单测
 * @desc zh/en panel 段键集合双向一致；meta 双语非空；zh panel 锚点零漂移守护。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import zhLocale from '../locale/zh.json';
import enLocale from '../locale/en.json';

describe('enterprise-account locale 键面', () => {
  it('zh/en panel 段键集合双向一致且非空', () => {
    const zhKeys = Object.keys(zhLocale.panel ?? {});
    const enKeys = Object.keys(enLocale.panel ?? {});
    expect(zhKeys.length).toBeGreaterThan(0);
    expect(zhKeys.every((key) => enKeys.includes(key))).toBe(true);
    expect(enKeys.every((key) => zhKeys.includes(key))).toBe(true);
  });

  it('字典值全为非空字符串（zh/en）', () => {
    for (const dict of [zhLocale, enLocale]) {
      for (const [key, value] of Object.entries(dict.panel ?? {})) {
        expect(typeof value, `panel.${key}`).toBe('string');
        expect(value.length, `panel.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('meta 双语描述在场（title/description zh/en 非空）', () => {
    for (const dict of [zhLocale, enLocale]) {
      expect(typeof dict.meta?.title).toBe('string');
      expect(dict.meta.title.length).toBeGreaterThan(0);
      expect(typeof dict.meta?.description).toBe('string');
      expect(dict.meta.description.length).toBeGreaterThan(0);
    }
  });

  it('zh panel 保有关键事实锚点', () => {
    expect(zhLocale.panel?.settings).toBe('设置');
    expect(zhLocale.panel?.defaultDisplayName).toBe('企业账号');
  });
});
