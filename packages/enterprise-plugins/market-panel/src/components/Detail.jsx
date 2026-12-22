/**
 * @file 插件市场面板 · 条目详情弹层
 * @desc 由 Panel 的遮罩包住，本组件是对话框本身。经通道以条目 id 拉取详情，呈现
 *   版本链、来源元数据、本机状态、技能碰撞警示与遮蔽排查。加载、错误重试、正常三态
 *   都留在弹层里。安装操作区在底部（InstallFlow）。目录原文不翻译；三态状态文案与
 *   plugin_market 工具 render 逐字一致，不翻译。
 * @author felix-he
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { marketCall } from '../rpc.js';
import { t } from '../locale.js';
import { markHue, markInitial } from '../mark.js';
import { statusText } from '../status-text.js';
import InstallFlow from './InstallFlow.jsx';

function formatSize(bytes) {
  const mib = 1024 * 1024;
  const v = bytes < mib ? bytes / 1024 : bytes / mib;
  return `${String(parseFloat(v.toFixed(1)))} ${bytes < mib ? 'KiB' : 'MiB'}`;
}

function originText(origin) {
  if (origin === 'original') return t('originOriginal');
  if (origin === 'upstream') return t('originUpstream');
  return origin;
}

function MetaRow({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function SiblingRow({ packages }) {
  if (!Array.isArray(packages) || packages.length === 0) return null;
  return (
    <MetaRow
      label={t('siblingPackages')}
      value={t('siblingPackagesList', { count: packages.length, list: packages.join(' ') })}
    />
  );
}

function VersionTable({ versions }) {
  return (
    <table className="mkt-table">
      <thead>
        <tr>
          <th>{t('versionCol')}</th>
          <th>{t('sizeCol')}</th>
          <th>{t('timeCol')}</th>
        </tr>
      </thead>
      <tbody>
        {versions.map((row, index) => (
          <tr key={row.version}>
            <td className="mkt-ver">
              v{row.version}
              {index === 0 ? <span className="mkt-chip">{t('latest')}</span> : null}
            </td>
            <td>{formatSize(row.size)}</td>
            <td>{new Date(row.createdAt).toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SkillPrecheck({ collision }) {
  return (
    <>
      {collision?.kind === 'local' ? (
        <div className="mkt-warn" role="alert">
          {t('collisionLocal')}
        </div>
      ) : null}
      {collision?.kind === 'market' ? (
        <div className="mkt-info">{t('collisionMarket', { version: collision.priorVersion })}</div>
      ) : null}
      <details className="mkt-hint">
        <summary>{t('shadowHintSummary')}</summary>
        <div>{t('shadowHint')}</div>
      </details>
    </>
  );
}

function DetailBody({ value, autoStart, autoSubmit, onInstalled, onBusy }) {
  const { entry } = value;
  const latest = entry.versions[0];
  const title = entry.displayName || entry.name;
  return (
    <>
      <div className="mkt-modal-head">
        <span className="mkt-mark" style={{ '--h': markHue(entry.name) }}>
          {markInitial(title)}
        </span>
        <div className="mkt-modal-id">
          <div className="mkt-modal-title">{title}</div>
          <div className="mkt-modal-sub">{entry.name}</div>
        </div>
      </div>
      <div className="mkt-modal-body">
        {entry.description ? <p className="mkt-lead">{entry.description}</p> : null}
        <div>
          <span className="mkt-badge">
            {entry.type === 'skill' ? t('badgeSkill') : t('badgePlugin')}
          </span>
        </div>
        <div className={`mkt-status${value.upgradable || value.localAhead ? ' up' : ''}`}>
          {statusText(value)}
        </div>
        {entry.type === 'skill' ? <SkillPrecheck collision={value.collision} /> : null}
        <section className="mkt-section">
          <h3 className="mkt-section-title">{t('versions')}</h3>
          <VersionTable versions={entry.versions} />
        </section>
        <section className="mkt-section">
          <h3 className="mkt-section-title">{t('source')}</h3>
          <dl className="mkt-meta">
            <MetaRow label={t('origin')} value={originText(latest.origin)} />
            <MetaRow label={t('upstreamRepo')} value={latest.upstreamRepo} />
            <MetaRow label={t('upstreamVersion')} value={latest.upstreamVersion} />
            <MetaRow label={t('license')} value={latest.license} />
            <SiblingRow packages={latest.siblingPackages} />
          </dl>
        </section>
      </div>
      <div className="mkt-modal-foot">
        <InstallFlow
          type={entry.type}
          name={entry.name}
          installed={value.installed}
          upgradable={value.upgradable}
          localAhead={value.localAhead}
          autoStart={autoStart}
          autoSubmit={autoSubmit}
          onBusy={onBusy}
          onInstalled={onInstalled}
        />
      </div>
    </>
  );
}

export default function MarketEntryDetail({
  id,
  autoStart,
  autoSubmit,
  busy,
  onClose,
  onInstalled,
  onBusy,
}) {
  const [data, setData] = useState(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const current = ++seq.current;
    setData(null);
    const r = await marketCall('detail', { id });
    if (current !== seq.current) return;
    setData(r);
  }, [id]);

  const reload = useCallback(async () => {
    const current = ++seq.current;
    const r = await marketCall('detail', { id });
    if (current !== seq.current) return;
    setData(r);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const handleInstalled = useCallback(() => {
    reload();
    onInstalled?.();
  }, [reload, onInstalled]);

  const title =
    data && data.ok ? data.value.entry.displayName || data.value.entry.name : t('title');

  return (
    <div
      className="mkt-modal"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="mkt-x"
        aria-label={t('close')}
        disabled={busy}
        onClick={onClose}
      >
        ×
      </button>
      {data === null ? (
        <div className="mkt-state" role="status">
          <span className="mkt-spin" aria-hidden="true" />
          <span>{t('detailLoading')}</span>
        </div>
      ) : null}
      {data && !data.ok ? (
        <div className="mkt-state mkt-error" role="alert">
          <span>{data.error?.message ?? t('detailError')}</span>
          <button type="button" className="mkt-btn" onClick={load}>
            {t('retry')}
          </button>
        </div>
      ) : null}
      {data && data.ok ? (
        <DetailBody
          value={data.value}
          autoStart={autoStart}
          autoSubmit={autoSubmit}
          onInstalled={handleInstalled}
          onBusy={onBusy}
        />
      ) : null}
    </div>
  );
}
