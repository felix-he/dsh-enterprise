/**
 * @file market-panel locale 双语键面结构单测
 * @desc zh/en panel 段键集合双向一致，值全为非空字符串。关键 chrome 文案做锚点，
 *   避免卡片空状态、孤儿警示和重启提示在改界面时被写丢。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import zhLocale from '../locale/zh.json';
import enLocale from '../locale/en.json';

const ZH_ANCHORS = [
  '企业插件市场',
  '没有匹配的条目',
  '本机市场安装 v{version}',
  '安装后不生效？',
  '请完全退出并重启 DeepSeek Harness',
];

describe('market-panel locale 键面', () => {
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

  it('zh 键值保有关键事实锚点', () => {
    const joined = Object.values(zhLocale.panel ?? {}).join('\n');
    for (const anchor of ZH_ANCHORS) {
      expect(joined).toContain(anchor);
    }
  });
});
