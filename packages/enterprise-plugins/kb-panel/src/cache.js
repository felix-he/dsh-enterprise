/**
 * @file KB 面板会话缓存
 * @desc 纯内存：tree 整棵缓存、doc LRU、asset 字节 LRU，按 vaultId 隔离，切换库不互相淘汰。
 *   doc/asset 命中后调用方跳过请求；tree 命中只供阅读目录先画，进入阅读模式仍会重拉。
 *   只存 Map，不写 localStorage、sessionStorage、IndexedDB 或文件。
 *   blob URL 由渲染组件创建，卸载时 revoke；本缓存只持有字节，淘汰条目不撤销仍在显示的 URL。
 * @author felix-he
 */

/** 单库文档条数默认上限 */
const DEFAULT_DOC_LIMIT = 50;

/** 单库附件字节默认上限 */
const DEFAULT_ASSET_MAX_BYTES = 32 * 1024 * 1024;

/**
 * 用 Map 插入序近似 LRU：命中后挪到最新端。
 * @param {Map<string, unknown>} map 插入序即新鲜度序
 * @param {string} key 缓存键
 * @returns {unknown} 命中值；没有该键时为 undefined
 */
function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const value = map.get(key);
  map.delete(key);
  map.set(key, value);
  return value;
}

/**
 * 按库隔离的文档 LRU。超出条数上限时从最旧端删除。
 * @param {number} limit 单库文档条数上限
 * @returns {{ get: Function, put: Function, size: Function }} 该库的文档读写与条数
 */
function createDocStore(limit) {
  const byVault = new Map();
  return {
    get(vaultId, path) {
      const map = byVault.get(vaultId);
      return map ? lruGet(map, path) : undefined;
    },
    /**
     * 写入文档。同键再次写入视为最新，超出上限时删掉最旧的。
     * @param {string} vaultId vault 业务键
     * @param {string} path 库内相对路径
     * @param {object} doc 文档载荷
     */
    put(vaultId, path, doc) {
      let map = byVault.get(vaultId);
      if (!map) {
        map = new Map();
        byVault.set(vaultId, map);
      }
      map.delete(path);
      map.set(path, doc);
      while (map.size > limit) {
        map.delete(map.keys().next().value);
      }
    },
    size(vaultId) {
      return byVault.get(vaultId)?.size ?? 0;
    },
  };
}

/**
 * 按库隔离的附件字节 LRU。账本为条目 Map 与已用字节。
 * @param {number} maxBytes 单库附件字节上限
 * @returns {{ get: Function, put: Function, bytes: Function, size: Function }} 该库的附件读写、已用字节与条数
 */
function createAssetStore(maxBytes) {
  const byVault = new Map();
  /**
   * 取该库的附件账本，没有则建空账。
   * @param {string} vaultId vault 业务键
   * @returns {{ map: Map<string, { size: number }>, bytes: number }} 条目与已用字节
   */
  const ensure = (vaultId) => {
    let entry = byVault.get(vaultId);
    if (!entry) {
      entry = { map: new Map(), bytes: 0 };
      byVault.set(vaultId, entry);
    }
    return entry;
  };
  return {
    get(vaultId, ref) {
      const store = byVault.get(vaultId);
      return store ? lruGet(store.map, ref) : undefined;
    },
    /**
     * 写入附件。同键先扣掉旧字节再替换。
     * 单条超过上限不入缓存并返回 null，调用方只在当次使用。
     * 超预算从最旧端淘汰，直到不超或只剩刚写入的这一条。
     * @param {string} vaultId vault 业务键
     * @param {string} ref 附件引用
     * @param {{ size?: number, bytes?: { byteLength: number } }} asset 字节；size 为整数时优先用它计量
     * @returns {object|null} 带 size 的入缓条目；单条超过上限时为 null
     */
    put(vaultId, ref, asset) {
      const size = Number.isInteger(asset?.size) ? asset.size : (asset?.bytes?.byteLength ?? 0);
      if (size > maxBytes) return null;
      const store = ensure(vaultId);
      const prev = store.map.get(ref);
      if (prev) store.bytes -= prev.size;
      store.map.delete(ref);
      store.map.set(ref, { ...asset, size });
      store.bytes += size;
      while (store.bytes > maxBytes && store.map.size > 1) {
        const oldestKey = store.map.keys().next().value;
        const oldest = store.map.get(oldestKey);
        store.map.delete(oldestKey);
        store.bytes -= oldest.size;
      }
      return { ...asset, size };
    },
    bytes(vaultId) {
      return byVault.get(vaultId)?.bytes ?? 0;
    },
    size(vaultId) {
      return byVault.get(vaultId)?.map.size ?? 0;
    },
  };
}

/**
 * 创建面板会话缓存。上限缺省或不是正整数时用默认常量。
 * @param {{ docLimit?: number, assetMaxBytes?: number }} [options] 单测可调的文档条数与附件字节上限
 * @returns {{ tree: { get: Function, put: Function }, doc: object, asset: object }} tree 整棵替换，doc 与 asset 为 LRU
 */
function createKbCache(options = {}) {
  const docLimit =
    Number.isInteger(options.docLimit) && options.docLimit > 0
      ? options.docLimit
      : DEFAULT_DOC_LIMIT;
  const assetMaxBytes =
    Number.isInteger(options.assetMaxBytes) && options.assetMaxBytes > 0
      ? options.assetMaxBytes
      : DEFAULT_ASSET_MAX_BYTES;
  const trees = new Map();
  return {
    tree: {
      get(vaultId) {
        return trees.get(vaultId);
      },
      put(vaultId, tree) {
        trees.set(vaultId, tree);
      },
    },
    doc: createDocStore(docLimit),
    asset: createAssetStore(assetMaxBytes),
  };
}

export { createKbCache, DEFAULT_ASSET_MAX_BYTES, DEFAULT_DOC_LIMIT };
