/**
 * @file 插件市场面板 · 安装交互子组件（技能与插件统一流）
 * @desc 详情视图条目的操作区（Panel 公共面不变，恒由 Detail 渲染——样式经 Panel 的
 *   StyleInjector 共享注入，本文件零样式逻辑）：安装三态按钮（未装「安装」/ upgradable
 *   「升级」/ 已装同版「重新安装」——行为同一 install 事务，仅文案分化，技能与插件同标）
 *   → 通道 install（type 随条目）→ confirmRequired 时呈现 GUI 确认对话框（技能专属
 *   域协议——插件无确认闸门，该分支对插件不触发；域层警示 message 原文直呈，含
 *   「本机内容将丢失且无法找回」核心句；确认以 confirm:true 重调，取消中止零改动）→
 *   安装期 300ms 轮询 installProgress 分相位呈现：download 相位有 total 比例条 + 百分比、
 *   无 total 不定式 + 已收字节；install 相位（插件 CLI 事务）不定式 + 输出末行（超长
 *   截尾由样式层负责）→ 成功文案（技能与 plugin_install 工具 render 逐字一致，技能附
 *   热生效提示、插件附须重启桌面提示与家族关联包行）/ 失败态 + 重试。安装逻辑恒调通道
 *   install（node 半透传域层 installExtension），面板内零事务逻辑（域层与 UI 薄壳分离）。
 *   autoStart 为真时在挂载后发起一次安装（卡片上的安装按钮走这条路径，进度和确认留在弹层）。
 *   onBusy 在 running / confirm 时为真，Panel 据此锁住换条目和关闭。插件成功时在逐字
 *   结果之上另给一行重启提示（chrome 文案，可翻译）；技能与插件成功文案本身不翻译——
 *   与 plugin_install 工具 render 逐字一致契约优先于单语纯净，en 活动语言下保持中文为
 *   已声明边界；域层 message（警示/错误）原文直呈不翻译。
 * @author felix-he
 */
/* global setInterval, clearInterval */
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPluginSubmitSuccess } from '../../../extension-market/lib/market/format-plugin-submit-success.js';
import { marketCall } from '../rpc.js';
import { t } from '../locale.js';

// 进度轮询间隔（通道为请求/响应形态无推送面，进度走 installProgress 轮询读取）
const PROGRESS_POLL_MS = 300;

// 已收字节人类可读（B/KB/MB，1 位小数）——不定式进度的已接收呈现
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// 技能成功文案（与 plugin_install 工具 render 逐字一致——同一域层，一致性体验）；
// 热生效是 DSH watcher 运行时事实，如实呈现
function skillSuccessText(v) {
  const hot = '（热生效——/ 列表立即可用，无需重启）';
  if (v.result === 'upgraded') {
    return `已升级：${v.name}@v${v.previousVersion} → v${v.version}${hot}`;
  }
  if (v.result === 'reinstalled') {
    return `已重新落位：${v.name}@v${v.version}（内容已恢复为市场版本，同版本重复安装幂等）${hot}`;
  }
  return `已安装：${v.name}@v${v.version}${v.overwrittenLocal ? '（已覆盖本机自建内容）' : ''}${hot}`;
}

// 插件成功文案：装载说明与重启 callout 来自安装结果（域层按 profile 写入，面板原文呈现）
function pluginSuccessText(v) {
  const loadNote = v.loadEffectNote ?? '';
  const reinstalledTail = v.reinstalledTail ?? '（版本与当前一致，幂等收敛）';
  let head;
  if (v.result === 'upgraded') {
    head = `已升级：${v.name}@v${v.previousVersion} → v${v.version}${loadNote}`;
  } else if (v.result === 'reinstalled') {
    head = `已重新安装：${v.name}@v${v.version}${reinstalledTail}`;
  } else {
    head = `已安装：${v.name}@v${v.version}${loadNote}`;
  }
  const lines = [head];
  if (Array.isArray(v.siblingPackages) && v.siblingPackages.length > 0) {
    lines.push(`家族关联包：${v.siblingPackages.join('、')}（随主包整体落位）`);
  }
  return lines.join('\n');
}

// 三态按钮文案（行为同一 install 事务，仅文案分化——域层 result 字段已分化报告；技能与插件同标）
function actionLabel(installed, upgradable, localAhead, entryType) {
  if (!installed) return t('install');
  if (entryType === 'plugin' && localAhead) return t('submitToMarket');
  return upgradable ? t('upgrade') : t('reinstall');
}

export default function InstallFlow({
  type,
  name,
  installed,
  upgradable,
  localAhead = false,
  autoStart = false,
  autoSubmit = false,
  onBusy,
  onInstalled,
}) {
  // flow：'running'=安装中；'confirm'=碰撞确认对话框；'done'=成功；'failed'=失败。
  // progress：null=尚无相位事实；running 相位快照 { stage, received?, total?, line? }
  //（download 缺省语义——节点半启动期无 stage 快照即下载相位）。组件状态在详情重拉
  //（安装成功后的静默刷新不重挂载）与再次发起时自然重置
  const [flow, setFlow] = useState(null);
  const [confirmMessage, setConfirmMessage] = useState('');
  const [resultValue, setResultValue] = useState(null);
  const [submitResultText, setSubmitResultText] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [progress, setProgress] = useState(null);
  const [runningKind, setRunningKind] = useState(null);
  const pollTimer = useRef(null);
  const autoStarted = useRef(false);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  // 卸载清理轮询 timer（未到期的挂起读取随组件消亡）
  useEffect(() => stopPolling, [stopPolling]);

  const startPolling = useCallback(() => {
    stopPolling();
    pollTimer.current = setInterval(async () => {
      const r = await marketCall('installProgress');
      // 仅接受 running 相位快照：终态以 install 请求返回为准（上一安装的残留 done/failed
      // 不覆盖本次呈现——两请求独立，进度槽为唯一共享态）
      if (r.ok && r.value.phase === 'running') {
        setProgress(r.value);
      }
    }, PROGRESS_POLL_MS);
  }, [stopPolling]);

  // 发起安装（confirm=true 为碰撞确认后的重调）：先无 confirm 调用——命中本机自建未确认
  // 即返回 confirmRequired（零下载零改动），GUI 对话框确认后携带 confirm 重走同一事务
  //（插件无确认闸门，confirmRequired 形态不触发）
  const startSubmit = useCallback(async () => {
    setFlow('running');
    setRunningKind('submit');
    setSubmitResultText('');
    setResultValue(null);
    const r = await marketCall('submit', { name });
    if (!r.ok) {
      setErrorMessage(r.error?.message ?? t('submitFailed'));
      setFlow('failed');
      setRunningKind(null);
      return;
    }
    setSubmitResultText(formatPluginSubmitSuccess(r.value));
    setFlow('done');
    setRunningKind(null);
    onInstalled?.();
  }, [name, onInstalled]);

  const startInstall = useCallback(
    async (confirm = false) => {
      setFlow('running');
      setRunningKind('install');
      setProgress(null);
      startPolling();
      const r = await marketCall('install', {
        name,
        type,
        ...(confirm ? { confirm: true } : {}),
      });
      stopPolling();
      if (!r.ok) {
        setErrorMessage(r.error?.message ?? t('installFailed'));
        setFlow('failed');
        return;
      }
      const value = r.value ?? {};
      if (value.confirmRequired) {
        setConfirmMessage(value.message ?? '');
        setFlow('confirm');
        return;
      }
      setResultValue(value);
      setFlow('done');
      setRunningKind(null);
      onInstalled?.(); // 静默重拉详情（状态行翻转）+ 失效浏览态缓存（Panel 侧）
    },
    [name, type, onInstalled, startPolling, stopPolling],
  );

  useEffect(() => {
    const active = flow === 'running' || flow === 'confirm';
    onBusy?.(active);
    return () => {
      if (active) onBusy?.(false);
    };
  }, [flow, onBusy]);

  useEffect(() => {
    if (autoStarted.current) return;
    if (autoSubmit) {
      autoStarted.current = true;
      startSubmit();
      return;
    }
    if (!autoStart) return;
    autoStarted.current = true;
    startInstall();
  }, [autoStart, autoSubmit, startInstall, startSubmit]);

  const busy = flow === 'running' || flow === 'confirm';
  const pct =
    progress && typeof progress.total === 'number' && progress.total > 0
      ? Math.min(100, Math.floor((progress.received / progress.total) * 100))
      : 0;

  // 分相位呈现：CLI 相位（插件官方通道事务）不定式 + 输出末行（首事件无 line 时为耗时
  // 引导文案）；下载相位有 total 比例条、无 total 不定式 + 已收字节；尚无快照为通用安装中文案
  const inInstallStage = progress?.stage === 'install';
  const successText = type === 'plugin' ? pluginSuccessText : skillSuccessText;

  return (
    <div className="mkt-install">
      <button
        type="button"
        className="mkt-btn mkt-btn-solid mkt-install-btn"
        disabled={busy}
        onClick={() => (localAhead ? startSubmit() : startInstall())}
      >
        {actionLabel(installed, upgradable, localAhead, type)}
      </button>
      {flow === 'running' ? (
        <div className="mkt-install-progress" role="status">
          {runningKind === 'submit' ? (
            <>
              <span className="mkt-spin" aria-hidden="true" />
              <span>{t('submitting')}</span>
            </>
          ) : inInstallStage ? (
            <>
              <span className="mkt-spin" aria-hidden="true" />
              <span className="mkt-install-line" title={progress.line}>
                {progress.line ?? t('installingDeps')}
              </span>
            </>
          ) : progress && typeof progress.total === 'number' ? (
            <>
              <div className="mkt-progress-bar">
                <div className="mkt-progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <span>{`${formatBytes(progress.received)} / ${formatBytes(progress.total)}（${pct}%）`}</span>
            </>
          ) : (
            <>
              <span className="mkt-spin" aria-hidden="true" />
              <span>
                {progress
                  ? t('downloading', { received: formatBytes(progress.received) })
                  : t('installing')}
              </span>
            </>
          )}
        </div>
      ) : null}
      {flow === 'done' && submitResultText ? (
        <div className="mkt-install-result" role="status">
          {submitResultText}
        </div>
      ) : null}
      {flow === 'done' && resultValue ? (
        <div className="mkt-foot-col">
          {type === 'plugin' && resultValue.restartCallout ? (
            <div className="mkt-callout">{resultValue.restartCallout}</div>
          ) : null}
          <div className="mkt-install-result" role="status">
            {successText(resultValue)}
          </div>
        </div>
      ) : null}
      {flow === 'failed' ? (
        <div className="mkt-install-error" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="mkt-btn"
            onClick={() => (localAhead ? startSubmit() : startInstall())}
          >
            {localAhead ? t('submitRetry') : t('installRetry')}
          </button>
        </div>
      ) : null}
      {flow === 'confirm' ? (
        <div className="mkt-install-overlay" role="presentation">
          <div
            className="mkt-install-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('installConfirmTitle')}
          >
            <div className="mkt-install-dialog-title">{t('installConfirmTitle')}</div>
            {/* 域层数据丢失警示 message 原文直呈（含「本机内容将丢失且无法找回」核心句） */}
            <div className="mkt-install-dialog-message">{confirmMessage}</div>
            <div className="mkt-install-dialog-actions">
              <button type="button" className="mkt-btn" onClick={() => setFlow(null)}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className="mkt-btn mkt-btn-danger"
                onClick={() => startInstall(true)}
              >
                {t('installConfirm')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
