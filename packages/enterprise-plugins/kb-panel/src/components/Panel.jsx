/**
 * @file 企业 KB 面板 · 主面板
 * @desc 阅读与「我的投稿」双模式；状态仅内存；401 横幅不清空已渲染内容。
 * @author felix-he
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { kbCall } from '../rpc.js';
import { t } from '../locale.js';
import { buildNameIndex } from '../resolver.js';
import { createKbCache } from '../cache.js';
import { resolveTreeLoad } from '../tree-load.js';
import DocView from './DocView.jsx';
import SearchBox from './SearchBox.jsx';
import Tree from './Tree.jsx';
import VaultSwitcher from './VaultSwitcher.jsx';
import ModeSwitch from './ModeSwitch.jsx';
import MySubmissions from './MySubmissions.jsx';
import { AuthBanner, EmptyView, ErrorView, Loading } from './States.jsx';
import { PANEL_CSS } from './panel-css.js';

/** 进程级 doc/tree/asset 缓存；投稿正文不写入此缓存 */
const cache = createKbCache();

/** 空库引导文案须在渲染期调用 t()，避免捕获 init 前的占位函数 */
const emptyVaultLines = () => [t('emptyVaultLine1'), t('emptyVaultLine2')];

/** 挂载时注入 PANEL_CSS，卸载移除 style 节点 */
function StyleInjector() {
  useEffect(() => {
    const el = document.createElement('style');
    el.textContent = PANEL_CSS;
    document.head.appendChild(el);
    return () => {
      el.remove();
    };
  }, []);
  return null;
}

/** 阅读 + 我的投稿双模式根组件 */
export default function KbPanel() {
  const [vaults, setVaults] = useState(null);
  const [vaultsError, setVaultsError] = useState(null);
  const [vaultId, setVaultId] = useState(null);
  const [tree, setTree] = useState(null);
  const [treeError, setTreeError] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [doc, setDoc] = useState(null);
  const [docError, setDocError] = useState(null);
  const [docLoading, setDocLoading] = useState(false);
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [lastQuery, setLastQuery] = useState('');
  const [authExpired, setAuthExpired] = useState(false);
  const [panelMode, setPanelMode] = useState('read');
  const vaultsSeq = useRef(0);
  const treeSeq = useRef(0);
  const docSeq = useRef(0);
  const searchSeq = useRef(0);

  /**
   * 通道失败分流；401 仅拉起横幅，不清空已渲染树/文档。
   * @param {{ ok: false, error?: { code?: string } }} r
   */
  const failWith = useCallback((r) => {
    if (r.error?.code === 'kb/auth-expired') setAuthExpired(true);
    return r.error;
  }, []);

  /** 供 DocView 附件链上报 401，保持引用稳定 */
  const handleAuthExpired = useCallback(() => setAuthExpired(true), []);

  const loadVaults = useCallback(async () => {
    const seq = ++vaultsSeq.current;
    setVaultsError(null);
    const r = await kbCall('listVaults', {});
    if (seq !== vaultsSeq.current) return;
    if (!r.ok) {
      setVaultsError(failWith(r));
      return;
    }
    setAuthExpired(false);
    const list = Array.isArray(r.value?.vaults) ? r.value.vaults : [];
    setVaults(list);
    setVaultId((current) =>
      current && list.some((v) => v.vaultId === current) ? current : (list[0]?.vaultId ?? null),
    );
  }, [failWith]);

  useEffect(() => {
    loadVaults();
  }, [loadVaults]);

  /**
   * 有缓存先画目录，并总是向服务端重拉。
   * 重拉失败且已有缓存时保留菜单，不盖成错误页；401 仍拉起横幅。
   * @param {string} id vaultId
   */
  const loadTree = useCallback(
    async (id) => {
      if (!id) return;
      setTreeError(null);
      const cachedTree = cache.tree.get(id);
      if (cachedTree) setTree(cachedTree);
      else setTree(null);
      const seq = ++treeSeq.current;
      const r = await kbCall('tree', { vaultId: id });
      if (seq !== treeSeq.current) return;
      if (!r.ok) failWith(r);
      const outcome = resolveTreeLoad(cachedTree, r);
      if (outcome.store) cache.tree.put(id, outcome.nodes);
      if (outcome.error) setTreeError(outcome.error);
      else setTree(outcome.nodes);
    },
    [failWith],
  );

  /** 切换 vault 时重置正文与检索；目录由进入阅读模式时重拉 */
  useEffect(() => {
    if (!vaultId) return;
    setTree(null);
    setTreeError(null);
    setDoc(null);
    setDocError(null);
    setDocLoading(false);
    setExpanded(new Set());
    setResults(null);
    setSearching(false);
    setSearchError(null);
  }, [vaultId]);

  /** 进入阅读模式（含从「我的投稿」切回）重拉目录，不清已打开的正文 */
  useEffect(() => {
    if (!vaultId || panelMode !== 'read') return;
    loadTree(vaultId);
  }, [vaultId, panelMode, loadTree]);

  const index = useMemo(() => buildNameIndex(tree ?? []), [tree]);

  const toggleDir = useCallback((dirPath) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }, []);

  const openDoc = useCallback(
    async (path) => {
      if (!vaultId || typeof path !== 'string' || path === '') return;
      setDocError(null);
      setExpanded((prev) => {
        const next = new Set(prev);
        const segments = path.split('/');
        for (let i = 1; i < segments.length; i += 1) next.add(segments.slice(0, i).join('/'));
        return next;
      });
      const cached = cache.doc.get(vaultId, path);
      if (cached) {
        setDoc(cached);
        return;
      }
      const seq = ++docSeq.current;
      setDocLoading(true);
      const r = await kbCall('doc', { vaultId, path });
      if (seq !== docSeq.current) return;
      setDocLoading(false);
      if (!r.ok) {
        setDocError(failWith(r));
        return;
      }
      setAuthExpired(false);
      cache.doc.put(vaultId, path, r.value);
      setDoc(r.value);
    },
    [vaultId, failWith],
  );

  const runSearch = useCallback(
    async (q) => {
      const query = typeof q === 'string' ? q.trim() : '';
      if (!vaultId) return;
      if (query === '') {
        searchSeq.current += 1;
        setResults(null);
        setSearching(false);
        setSearchError(null);
        return;
      }
      const seq = ++searchSeq.current;
      setLastQuery(query);
      setSearching(true);
      setSearchError(null);
      const r = await kbCall('search', { vaultId, q: query, limit: 20 });
      if (seq !== searchSeq.current) return;
      setSearching(false);
      if (!r.ok) {
        setSearchError(failWith(r));
        return;
      }
      setResults(Array.isArray(r.value?.results) ? r.value.results : []);
    },
    [vaultId, failWith],
  );

  const searchActive = searching || results !== null || searchError !== null;

  return (
    <div className="kbp-root">
      <StyleInjector />
      {authExpired ? <AuthBanner onRetry={loadVaults} /> : null}
      <div className="kbp-toolbar">
        {panelMode === 'read' ? (
          <>
            <VaultSwitcher vaults={vaults ?? []} value={vaultId} onChange={setVaultId} />
            {vaultId ? <SearchBox key={vaultId} onSearch={runSearch} /> : null}
          </>
        ) : null}
        <ModeSwitch value={panelMode} onChange={setPanelMode} />
      </div>
      {panelMode === 'mine' ? (
        <MySubmissions failWith={failWith} />
      ) : (
        <div className="kbp-body">
          <div className="kbp-side">
            {vaults === null && !vaultsError ? <Loading label={t('loadingVaults')} /> : null}
            {vaultsError ? <ErrorView message={vaultsError.message} onRetry={loadVaults} /> : null}
            {vaults !== null && vaults.length === 0 ? (
              <EmptyView title={t('emptyVaultsTitle')} lines={emptyVaultLines()} />
            ) : null}
            {vaultId && !searchActive ? (
              treeError ? (
                <ErrorView message={treeError.message} onRetry={() => loadTree(vaultId)} />
              ) : tree === null ? (
                <Loading label={t('loadingTree')} />
              ) : tree.length === 0 ? (
                <EmptyView title={t('emptyTreeTitle')} />
              ) : (
                <Tree
                  nodes={tree}
                  expanded={expanded}
                  selectedPath={doc?.path ?? null}
                  onToggle={toggleDir}
                  onSelect={openDoc}
                />
              )
            ) : null}
            {vaultId && searchActive ? (
              <div className="kbp-search-results">
                {searching ? <Loading label={t('searching')} /> : null}
                {searchError ? (
                  <ErrorView message={searchError.message} onRetry={() => runSearch(lastQuery)} />
                ) : null}
                {!searching && !searchError && results !== null ? (
                  results.length === 0 ? (
                    <EmptyView title={t('noResults', { query: lastQuery })} />
                  ) : (
                    results.map((hit) => (
                      <button
                        key={hit.path}
                        type="button"
                        className="kbp-hit"
                        onClick={() => openDoc(hit.path)}
                      >
                        <span className="kbp-hit-title">{hit.title}</span>
                        <span className="kbp-hit-path">{hit.path}</span>
                        <span className="kbp-hit-snippet">{hit.snippet}</span>
                      </button>
                    ))
                  )
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="kbp-main kbp-main-centered">
            <div className="kbp-main-inner">
              {docLoading ? <div className="kbp-doc-loading">{t('loadingDoc')}</div> : null}
              {docError ? <div className="kbp-doc-error">{docError.message}</div> : null}
              {doc ? (
                <DocView
                  doc={doc}
                  vaultId={vaultId}
                  index={index}
                  cache={cache}
                  onOpenDoc={openDoc}
                  onAuthExpired={handleAuthExpired}
                />
              ) : !docLoading && !docError ? (
                <EmptyView title={t('noDocTitle')} lines={[t('noDocLine')]} />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
