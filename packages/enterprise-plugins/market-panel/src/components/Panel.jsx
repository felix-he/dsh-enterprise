/**
 * @file 插件市场面板 · 主面板
 * @desc 卡片浏览（技能 / 插件页签、检索、安装状态）与详情弹层。检索经防抖透传域层
 *   keyword 重拉，过滤逻辑恒在域层；页签是视图层呈现选择，不重新拉取。域层 note 不渲染
 *   （那句工具口吻留给 plugin_market）。孤儿警示只在技能页出现，搜索无结果时也保留。
 *   详情是压在目录上的弹层，浏览数据留在 state，关闭不重拉，除非安装改写了本机状态。
 *   安装进行中（含覆盖确认）不可关弹层、不可换条目：进度槽全局只有一个。
 *   三态状态文案见 status-text.js，与 plugin_market 工具 render 逐字一致，不翻译。
 * @author felix-he
 */
/* global document, setTimeout, clearTimeout */
import { useCallback, useEffect, useRef, useState } from 'react';
import { marketCall } from '../rpc.js';
import { t } from '../locale.js';
import { markHue, markInitial } from '../mark.js';
import { statusText } from '../status-text.js';
import { PANEL_CSS } from './panel-css.js';
import MarketEntryDetail from './Detail.jsx';

const SEARCH_DEBOUNCE_MS = 300;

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

function actionLabel(entry) {
  if (!entry.installed) return t('install');
  if (entry.type === 'plugin' && entry.localAhead) return t('submitToMarket');
  return entry.upgradable ? t('upgrade') : t('reinstall');
}

function actionClass(entry) {
  if (!entry.installed) return 'mkt-btn';
  if (entry.type === 'plugin' && entry.localAhead) return 'mkt-btn mkt-btn-upgrade';
  return entry.upgradable ? 'mkt-btn mkt-btn-upgrade' : 'mkt-btn mkt-btn-quiet';
}

function EntryCard({ entry, open, locked, onOpen, onInstall }) {
  const title = entry.displayName || entry.name;
  return (
    <article className={`mkt-card${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="mkt-card-open"
        disabled={locked}
        onClick={() => onOpen(entry.id)}
      >
        <span className="mkt-mark" style={{ '--h': markHue(entry.name) }}>
          {markInitial(title)}
        </span>
        <span className="mkt-card-main">
          <span className="mkt-title">{title}</span>
          {entry.description ? <span className="mkt-desc">{entry.description}</span> : null}
          <span className={`mkt-status${entry.upgradable || entry.localAhead ? ' up' : ''}`}>
            {statusText(entry)}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={actionClass(entry)}
        disabled={locked}
        onClick={() => onInstall(entry.id, entry.type === 'plugin' && entry.localAhead)}
      >
        {actionLabel(entry)}
      </button>
    </article>
  );
}

function EmptyState({ title, hint }) {
  return (
    <div className="mkt-empty">
      <strong>{title}</strong>
      {hint ? <span>{hint}</span> : null}
    </div>
  );
}

function BrowseBody({ entries, orphaned, tab, appliedKeyword, openId, locked, onOpen, onInstall }) {
  const visible = entries.filter((entry) => entry.type === tab);
  const searching = typeof appliedKeyword === 'string' && appliedKeyword !== '';
  let list = null;
  if (entries.length === 0 && searching) {
    list = <EmptyState title={t('emptySearch')} hint={t('emptySearchHint')} />;
  } else if (entries.length === 0) {
    list = <EmptyState title={t('empty')} />;
  } else if (visible.length === 0) {
    list = <EmptyState title={t('emptyFiltered')} />;
  } else {
    list = visible.map((entry) => (
      <EntryCard
        key={entry.id}
        entry={entry}
        open={openId === entry.id}
        locked={locked}
        onOpen={onOpen}
        onInstall={onInstall}
      />
    ));
  }
  return (
    <div className="mkt-scroll">
      {tab === 'skill'
        ? (orphaned ?? []).map((item) => (
            <div key={item.name} className="mkt-orphan">
              {t('orphaned', { name: item.name, version: item.installedVersion })}
            </div>
          ))
        : null}
      <div className="mkt-grid">{list}</div>
    </div>
  );
}

export default function MarketPanel() {
  const [data, setData] = useState(null);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [tab, setTab] = useState('skill');
  const seq = useRef(0);
  const debounceTimer = useRef(null);
  const lastFired = useRef(undefined);
  const browseDirty = useRef(false);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const load = useCallback(async (kw) => {
    const current = ++seq.current;
    setData(null);
    const r = await marketCall('browse', { keyword: kw });
    if (current !== seq.current) return;
    setData(r);
  }, []);

  useEffect(() => {
    load(undefined);
  }, [load]);

  useEffect(
    () => () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    },
    [],
  );

  const closeView = useCallback(() => {
    if (busyRef.current) return;
    setView(null);
    if (browseDirty.current) {
      browseDirty.current = false;
      load(lastFired.current);
    }
  }, [load]);

  useEffect(() => {
    if (!view) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') closeView();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [view, closeView]);

  const handleSearchInput = (event) => {
    const value = event.target.value;
    setKeyword(value);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      const kw = value.trim() === '' ? undefined : value;
      if (kw === lastFired.current) return;
      lastFired.current = kw;
      load(kw);
    }, SEARCH_DEBOUNCE_MS);
  };

  const openEntry = (id, autoInstall, autoSubmit = false) => {
    if (busyRef.current) return;
    setView({ id, autoInstall, autoSubmit });
  };

  const onBackdropMouseDown = (event) => {
    if (event.target === event.currentTarget) closeView();
  };

  return (
    <div className="mkt-root">
      <StyleInjector />
      <div className="mkt-toolbar">
        <div className="mkt-tabs" role="tablist" aria-label={t('filterAria')}>
          <button
            type="button"
            className="mkt-tab"
            role="tab"
            aria-selected={tab === 'skill'}
            onClick={() => setTab('skill')}
          >
            {t('filterSkills')}
          </button>
          <button
            type="button"
            className="mkt-tab"
            role="tab"
            aria-selected={tab === 'plugin'}
            onClick={() => setTab('plugin')}
          >
            {t('filterPlugins')}
          </button>
        </div>
        <label className="mkt-search">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            placeholder={tab === 'skill' ? t('searchSkills') : t('searchPlugins')}
            value={keyword}
            onChange={handleSearchInput}
            aria-label={t('searchAria')}
          />
        </label>
      </div>
      {data === null ? (
        <div className="mkt-state" role="status">
          <span className="mkt-spin" aria-hidden="true" />
          <span>{t('loading')}</span>
        </div>
      ) : null}
      {data && !data.ok ? (
        <div className="mkt-state mkt-error" role="alert">
          <span>{data.error?.message ?? t('browseError')}</span>
          <button type="button" className="mkt-btn" onClick={() => load(lastFired.current)}>
            {t('retry')}
          </button>
        </div>
      ) : null}
      {data && data.ok ? (
        <BrowseBody
          entries={data.value.entries}
          orphaned={data.value.orphaned}
          tab={tab}
          appliedKeyword={lastFired.current}
          openId={view?.id ?? null}
          locked={busy}
          onOpen={(id) => openEntry(id, false, false)}
          onInstall={(id, autoSubmit) => openEntry(id, !autoSubmit, autoSubmit)}
        />
      ) : null}
      {view ? (
        <div className="mkt-backdrop" onMouseDown={onBackdropMouseDown}>
          <MarketEntryDetail
            key={view.id}
            id={view.id}
            autoStart={view.autoInstall}
            autoSubmit={view.autoSubmit}
            busy={busy}
            onClose={closeView}
            onBusy={setBusy}
            onInstalled={() => {
              browseDirty.current = true;
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
