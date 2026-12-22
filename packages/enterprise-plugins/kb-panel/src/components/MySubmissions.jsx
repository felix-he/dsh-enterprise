/**
 * @file 知识库面板 · 我的投稿
 * @desc 统计、按库筛选、列表分页与按需拉取提交版正文；不缓存正文、链接不可跳转正式库。
 * @author felix-he
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { kbCall } from '../rpc.js';
import { t } from '../locale.js';
import { stripLeadingFrontmatter } from '../submission-body.js';
import { EmptyView, ErrorView, Loading } from './States.jsx';

/** 列表分页每页条数（与通道默认上限一致） */
const PAGE_SIZE = 50;

/** 投稿状态 → locale 键 */
const STATUS_LABEL = {
  pending: 'statusPending',
  approved: 'statusApproved',
  rejected: 'statusRejected',
};

/** 投稿状态 → 徽标样式类 */
const STATUS_CLASS = {
  pending: 'kbp-badge-pending',
  approved: 'kbp-badge-approved',
  rejected: 'kbp-badge-rejected',
};

/**
 * 库筛选芯片展示名
 * @param {string} vaultId
 * @param {string|null|undefined} displayName
 * @returns {string} 优先 displayName，否则 vaultId
 */
function vaultLabel(vaultId, displayName) {
  if (typeof displayName === 'string' && displayName.trim()) return displayName.trim();
  return vaultId;
}

/**
 * 列表行与详情标题
 * @param {{ suggestedTitle?: string|null, suggestedPath?: string|null }} item
 * @returns {string}
 */
function rowTitle(item) {
  if (typeof item.suggestedTitle === 'string' && item.suggestedTitle.trim()) {
    return item.suggestedTitle.trim();
  }
  if (typeof item.suggestedPath === 'string' && item.suggestedPath.trim()) {
    return item.suggestedPath.trim();
  }
  return t('submissionUntitled');
}

/**
 * 审核状态徽标
 * @param {{ status: string }} props
 * @returns {import('react').JSX.Element}
 */
function StatusBadge({ status }) {
  const key = STATUS_LABEL[status];
  if (!key) return <span className="kbp-badge">{status}</span>;
  return <span className={`kbp-badge ${STATUS_CLASS[status] ?? ''}`}>{t(key)}</span>;
}

/**
 * 投稿正文 Markdown 组件映射：链与图不可外联、不可跳转正式库
 */
const submissionMdComponents = {
  a({ children }) {
    return (
      <span className="kbp-sub-link-disabled" title={t('submissionLinkBlocked')}>
        {children}
      </span>
    );
  },
  img({ alt, src }) {
    return (
      <span className="kbp-asset kbp-asset-blocked" title={t('externalImageBlocked')}>
        {alt || src}
      </span>
    );
  },
};

/**
 * 我的投稿主视图
 * @param {{ failWith: (r: { ok: false, error: object }) => object }} props 与 Panel 共用的通道错误分流
 * @returns {import('react').JSX.Element}
 */
export default function MySubmissions({ failWith }) {
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(null);
  const [vaultFilter, setVaultFilter] = useState(null);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  /** 丢弃卸载或过期的 stats 请求 */
  const statsSeq = useRef(0);
  /** 丢弃 vault 切换或竞态下的 list 请求 */
  const listSeq = useRef(0);
  /** 丢弃快速切换行时的 detail 请求 */
  const detailSeq = useRef(0);

  const totals = useMemo(() => {
    const rows = Array.isArray(stats?.byVault) ? stats.byVault : [];
    return rows.reduce(
      (acc, v) => ({
        total: acc.total + (v.total ?? 0),
        pending: acc.pending + (v.pending ?? 0),
        approved: acc.approved + (v.approved ?? 0),
        rejected: acc.rejected + (v.rejected ?? 0),
      }),
      { total: 0, pending: 0, approved: 0, rejected: 0 },
    );
  }, [stats]);

  /**
   * 拉取按库汇总统计
   * @returns {Promise<void>}
   */
  const loadStats = useCallback(async () => {
    const seq = ++statsSeq.current;
    setStatsError(null);
    const r = await kbCall('submissionStats', {});
    if (seq !== statsSeq.current) return;
    if (!r.ok) {
      setStatsError(failWith(r));
      return;
    }
    setStats(r.value ?? null);
  }, [failWith]);

  /**
   * 拉取列表；非 append 时立即清空列表与详情态
   * @param {{ offset: number, append: boolean }} opts
   * @returns {Promise<void>}
   */
  const fetchList = useCallback(
    async ({ offset, append }) => {
      const seq = ++listSeq.current;
      if (append) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setListLoading(true);
        setListError(null);
        setLoadMoreError(null);
        setItems([]);
        setSelectedId(null);
        setDetail(null);
        setDetailError(null);
      }
      const r = await kbCall('submissionList', {
        vaultId: vaultFilter ?? undefined,
        limit: PAGE_SIZE,
        offset,
      });
      if (seq !== listSeq.current) return;
      if (append) setLoadingMore(false);
      else setListLoading(false);
      if (!r.ok) {
        const err = failWith(r);
        if (append) setLoadMoreError(err);
        else setListError(err);
        return;
      }
      const batch = Array.isArray(r.value?.submissions) ? r.value.submissions : [];
      const nextTotal = typeof r.value?.total === 'number' ? r.value.total : batch.length;
      setTotal(nextTotal);
      setItems((prev) => (append ? [...prev, ...batch] : batch));
    },
    [vaultFilter, failWith],
  );

  useEffect(() => {
    loadStats();
    return () => {
      statsSeq.current += 1;
    };
  }, [loadStats]);

  useEffect(() => {
    fetchList({ offset: 0, append: false });
  }, [fetchList]);

  /**
   * 选中一条并拉取提交版正文
   * @param {string} id 投稿 id
   * @returns {Promise<void>}
   */
  const openDetail = useCallback(
    async (id) => {
      setSelectedId(id);
      const seq = ++detailSeq.current;
      setDetail(null);
      setDetailLoading(true);
      setDetailError(null);
      const r = await kbCall('submissionDetail', { id });
      if (seq !== detailSeq.current) return;
      setDetailLoading(false);
      if (!r.ok) {
        setDetailError(failWith(r));
        return;
      }
      setDetail(r.value);
    },
    [failWith],
  );

  const hasMore = items.length < total;
  const mdComponents = useMemo(() => submissionMdComponents, []);

  return (
    <div className="kbp-mine">
      <div className="kbp-mine-head">
        {statsError ? (
          <ErrorView message={statsError.message} onRetry={loadStats} />
        ) : stats === null ? (
          <Loading label={t('loadingSubmissionsStats')} />
        ) : (
          <>
            <div className="kbp-mine-summary">
              <span className="kbp-mine-sum-item">
                <strong>{totals.total}</strong> {t('statTotal')}
              </span>
              <span className="kbp-mine-sum-item">
                <strong>{totals.pending}</strong> {t('statPending')}
              </span>
              <span className="kbp-mine-sum-item">
                <strong>{totals.approved}</strong> {t('statApproved')}
              </span>
              <span className="kbp-mine-sum-item">
                <strong>{totals.rejected}</strong> {t('statRejected')}
              </span>
            </div>
            <div className="kbp-mine-filters">
              <button
                type="button"
                className={`kbp-chip${vaultFilter === null ? ' selected' : ''}`}
                onClick={() => setVaultFilter(null)}
              >
                {t('filterAllVaults')}
              </button>
              {(stats.byVault ?? []).map((v) => (
                <button
                  key={v.vaultId}
                  type="button"
                  className={`kbp-chip${vaultFilter === v.vaultId ? ' selected' : ''}`}
                  onClick={() => setVaultFilter(v.vaultId)}
                >
                  {vaultLabel(v.vaultId, v.displayName)}（{v.total}）
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="kbp-mine-body">
        <div className="kbp-side kbp-mine-list">
          {listLoading ? <Loading label={t('loadingSubmissions')} /> : null}
          {listError ? (
            <ErrorView
              message={listError.message}
              onRetry={() => fetchList({ offset: 0, append: false })}
            />
          ) : null}
          {!listLoading && !listError && items.length === 0 ? (
            <EmptyView title={t('emptySubmissionsTitle')} lines={[t('emptySubmissionsLine')]} />
          ) : null}
          {!listLoading && !listError && items.length > 0 ? (
            <div className="kbp-sub-list">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`kbp-sub-row${selectedId === item.id ? ' selected' : ''}`}
                  onClick={() => openDetail(item.id)}
                >
                  <span className="kbp-sub-row-title">{rowTitle(item)}</span>
                  <span className="kbp-sub-row-meta">
                    <span className="kbp-sub-vault">{item.vaultId}</span>
                    <StatusBadge status={item.status} />
                  </span>
                </button>
              ))}
              {hasMore ? (
                <>
                  <button
                    type="button"
                    className="kbp-btn kbp-load-more"
                    disabled={loadingMore}
                    onClick={() => fetchList({ offset: items.length, append: true })}
                  >
                    {loadingMore ? t('loading') : t('loadMoreSubmissions')}
                  </button>
                  {loadMoreError ? (
                    <p className="kbp-load-more-error" role="alert">
                      {loadMoreError.message ?? t('loadMoreFailed')}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="kbp-main kbp-main-centered">
          {!selectedId ? (
            <EmptyView title={t('noSubmissionTitle')} lines={[t('noSubmissionLine')]} />
          ) : detailLoading ? (
            <Loading label={t('loadingSubmissionBody')} />
          ) : detailError ? (
            <ErrorView message={detailError.message} onRetry={() => openDetail(selectedId)} />
          ) : detail ? (
            <article className="kbp-sub-detail">
              <header className="kbp-doc-head">
                <h1 className="kbp-doc-title">{rowTitle(detail)}</h1>
                <p className="kbp-crumb">
                  {t('submissionVaultLabel')}：{detail.vaultId}
                  {detail.suggestedPath ? ` · ${detail.suggestedPath}` : ''}
                </p>
                <div className="kbp-sub-detail-tags">
                  <StatusBadge status={detail.status} />
                  <span className="kbp-sub-notice">{t('submissionBodyNotice')}</span>
                </div>
              </header>
              <div className="kbp-md">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                  {stripLeadingFrontmatter(detail.content ?? '')}
                </ReactMarkdown>
              </div>
            </article>
          ) : null}
        </div>
      </div>
    </div>
  );
}
