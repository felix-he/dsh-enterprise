// 缓存纯逻辑单测（合成中文脱敏样本，不依赖 react，可独立运行）：
// doc LRU（默认 50 / get 刷新新鲜度 / vault 隔离）、asset 字节预算 LRU（淘汰最旧 /
// 新鲜度 / 单条超预算不入缓 / 重复 put 去重 / vault 隔离）、tree 命中语义、命中跳过 rpc 的前提。
import { describe, expect, it } from 'vitest';
import { createKbCache, DEFAULT_ASSET_MAX_BYTES, DEFAULT_DOC_LIMIT } from '../src/cache.js';

const VAULT_A = 'kb-甲';
const VAULT_B = 'kb-乙';

describe('doc LRU（按 vault 隔离）', () => {
  it('超限淘汰最旧条目；默认上限 50 条', () => {
    const cache = createKbCache();
    for (let i = 0; i < DEFAULT_DOC_LIMIT + 1; i += 1) {
      cache.doc.put(VAULT_A, `文档-${i}.md`, { path: `文档-${i}.md` });
    }
    expect(DEFAULT_DOC_LIMIT).toBe(50);
    expect(cache.doc.size(VAULT_A)).toBe(DEFAULT_DOC_LIMIT);
    expect(cache.doc.get(VAULT_A, '文档-0.md')).toBeUndefined(); // 最旧被逐
    expect(cache.doc.get(VAULT_A, `文档-${DEFAULT_DOC_LIMIT}.md`)).toEqual({ path: `文档-${DEFAULT_DOC_LIMIT}.md` });
  });

  it('get 刷新新鲜度：最近访问的条目不再是最旧', () => {
    const cache = createKbCache({ docLimit: 2 });
    cache.doc.put(VAULT_A, '甲-1.md', { id: 1 });
    cache.doc.put(VAULT_A, '甲-2.md', { id: 2 });
    expect(cache.doc.get(VAULT_A, '甲-1.md')).toEqual({ id: 1 }); // 刷新甲-1
    cache.doc.put(VAULT_A, '甲-3.md', { id: 3 }); // 超限淘汰最旧（甲-2）
    expect(cache.doc.get(VAULT_A, '甲-2.md')).toBeUndefined();
    expect(cache.doc.get(VAULT_A, '甲-1.md')).toEqual({ id: 1 });
    expect(cache.doc.get(VAULT_A, '甲-3.md')).toEqual({ id: 3 });
  });

  it('vault 隔离：A vault 的淘汰不影响 B vault', () => {
    const cache = createKbCache({ docLimit: 1 });
    cache.doc.put(VAULT_A, '共享文档.md', { v: 'a1' });
    cache.doc.put(VAULT_A, '另一篇.md', { v: 'a2' }); // A 淘汰共享文档
    expect(cache.doc.get(VAULT_A, '共享文档.md')).toBeUndefined();
    cache.doc.put(VAULT_B, '共享文档.md', { v: 'b1' });
    expect(cache.doc.get(VAULT_B, '共享文档.md')).toEqual({ v: 'b1' });
    expect(cache.doc.size(VAULT_B)).toBe(1);
  });
});

describe('asset 字节预算 LRU', () => {
  it('超预算按 LRU 淘汰最旧条目（字节账随淘汰递减）', () => {
    const cache = createKbCache({ assetMaxBytes: 100 });
    expect(cache.asset.put(VAULT_A, '示意图-1.png', { mime: 'image/png', bytes: new Uint8Array(60) })).not.toBeNull();
    expect(cache.asset.put(VAULT_A, '示意图-2.png', { mime: 'image/png', bytes: new Uint8Array(60) })).not.toBeNull();
    expect(cache.asset.get(VAULT_A, '示意图-1.png')).toBeUndefined(); // 120 > 100 → 淘汰最旧
    expect(cache.asset.get(VAULT_A, '示意图-2.png')).not.toBeUndefined();
    expect(cache.asset.bytes(VAULT_A)).toBe(60);
  });

  it('get 刷新新鲜度：最近使用的附件最后被淘汰', () => {
    const cache = createKbCache({ assetMaxBytes: 100 });
    cache.asset.put(VAULT_A, 'a.png', { mime: 'image/png', bytes: new Uint8Array(60) });
    cache.asset.put(VAULT_A, 'b.png', { mime: 'image/png', bytes: new Uint8Array(30) }); // 90 ≤ 100 共存
    expect(cache.asset.get(VAULT_A, 'a.png')).not.toBeUndefined(); // 刷新 a
    cache.asset.put(VAULT_A, 'c.png', { mime: 'image/png', bytes: new Uint8Array(30) }); // 120 > 100 → 淘 b
    expect(cache.asset.get(VAULT_A, 'b.png')).toBeUndefined();
    expect(cache.asset.get(VAULT_A, 'a.png')).not.toBeUndefined();
    expect(cache.asset.get(VAULT_A, 'c.png')).not.toBeUndefined();
    expect(cache.asset.bytes(VAULT_A)).toBe(90);
  });

  it('单条超预算 → 不入缓存（返回 null），调用方一次性使用', () => {
    const cache = createKbCache({ assetMaxBytes: 100 });
    expect(cache.asset.put(VAULT_A, '超大视频.mp4', { mime: 'video/mp4', bytes: new Uint8Array(150) })).toBeNull();
    expect(cache.asset.size(VAULT_A)).toBe(0);
    expect(cache.asset.get(VAULT_A, '超大视频.mp4')).toBeUndefined();
  });

  it('重复 put 同一 ref 更新条目与预算（不重复计数）', () => {
    const cache = createKbCache({ assetMaxBytes: 100 });
    cache.asset.put(VAULT_A, 'x.png', { mime: 'image/png', bytes: new Uint8Array(60) });
    cache.asset.put(VAULT_A, 'x.png', { mime: 'image/png', bytes: new Uint8Array(40) });
    expect(cache.asset.size(VAULT_A)).toBe(1);
    expect(cache.asset.bytes(VAULT_A)).toBe(40);
  });

  it('vault 隔离：各 vault 独立预算，切换不互逐', () => {
    const cache = createKbCache({ assetMaxBytes: 100 });
    cache.asset.put(VAULT_A, '共享图.png', { mime: 'image/png', bytes: new Uint8Array(90) });
    cache.asset.put(VAULT_B, '共享图.png', { mime: 'image/png', bytes: new Uint8Array(90) });
    expect(cache.asset.bytes(VAULT_A)).toBe(90);
    expect(cache.asset.bytes(VAULT_B)).toBe(90);
  });

  it('默认附件预算 32MB', () => {
    expect(DEFAULT_ASSET_MAX_BYTES).toBe(32 * 1024 * 1024);
  });
});

describe('tree 缓存', () => {
  it('put/get 命中（同引用透传，无拷贝），vault 间隔离', () => {
    const cache = createKbCache();
    const tree = [{ name: '概述.md', path: '概述.md', type: 'md', title: '概述' }];
    cache.tree.put(VAULT_A, tree);
    expect(cache.tree.get(VAULT_A)).toBe(tree);
    expect(cache.tree.get(VAULT_B)).toBeUndefined();
  });
});

describe('命中不发请求（调用方语义前提）', () => {
  it('doc/asset get 命中返回条目本身（含字节引用），调用方据此跳过 rpc', () => {
    const cache = createKbCache();
    cache.doc.put(VAULT_A, '概述.md', { path: '概述.md', content: '# 概述' });
    expect(cache.doc.get(VAULT_A, '概述.md')).toEqual({ path: '概述.md', content: '# 概述' });
    const bytes = new Uint8Array([0x89, 0x50, 0x4e]);
    cache.asset.put(VAULT_A, '示意图-产线.png', { mime: 'image/png', bytes });
    const hit = cache.asset.get(VAULT_A, '示意图-产线.png');
    expect(hit.bytes).toBe(bytes); // 字节同引用：组件据此重建 blob URL，无网络请求
  });
});
