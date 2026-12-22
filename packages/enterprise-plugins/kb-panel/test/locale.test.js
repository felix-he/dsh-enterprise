/**
 * @file kb-panel locale 双语键面结构单测
 * @desc zh/en panel 段键集合双向一致 + 值全为非空字符串 + meta 双语在场 + zh 键值与既有
 *   chrome 文案零漂移锚点（防内容演进时关键事实静默丢失——market-guide 锚点同款纪律）。
 *   locale 机制的运行时行为（register/bind/切换重渲染）由真机走查覆盖（market-panel 同款
 *   先例已验证宿主契约）。
 * @author felix-he
 */
import { describe, expect, it } from 'vitest';
import zhLocale from '../locale/zh.json';
import enLocale from '../locale/en.json';

// zh 锚点 = 面板自有 chrome 的关键事实面：侧栏入口名、空知识库两行引导（start 与授权
// 两种可能）、401 引导横幅、附件占位与外链图片拦截语义
const ZH_ANCHORS = [
  '企业知识库',
  '若尚未运行 dsh-ent start',
  '请联系管理员为你的账号开通知识库权限',
  'KB 凭据已过期，请重新运行 dsh-ent start 刷新',
  '附件超出大小上限',
  '外部图片不加载',
];

describe('kb-panel locale 键面', () => {
  it('zh/en panel 段键集合双向一致且非空', () => {
    const zhKeys = Object.keys(zhLocale.panel ?? {});
    const enKeys = Object.keys(enLocale.panel ?? {});
    expect(zhKeys.length).toBeGreaterThan(0);
    expect(zhKeys.every((k) => enKeys.includes(k))).toBe(true);
    expect(enKeys.every((k) => zhKeys.includes(k))).toBe(true);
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

  it('zh 键值保有关键事实锚点（零漂移守护）', () => {
    const joined = Object.values(zhLocale.panel ?? {}).join('\n');
    for (const anchor of ZH_ANCHORS) {
      expect(joined).toContain(anchor);
    }
  });
});
