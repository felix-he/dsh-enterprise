// KB 面板 · 通用状态组件（状态完备：加载 / 空 / 错误 / 401 引导）
// 纯展示，类名统一 kbp- 前缀（样式集中在 panel-css.js，由 Panel StyleInjector 注入）
// chrome 文案经 t() 双语（宿主 locale 服务，src/locale.js）；通道错误 message 为 node 半
// 中文原文直呈不翻译（en 活动语言下保持中文——market-panel 同款已声明边界）
import { t } from '../locale.js';

function Loading({ label }) {
  return (
    <div className="kbp-state" role="status">
      <span className="kbp-spin" aria-hidden="true" />
      <span>{label ?? t('loading')}</span>
    </div>
  );
}

// 空态：lines 覆盖「未运行 start」与「未授权」两种不可区分的可能（文案要求）
function EmptyView({ title, lines = [] }) {
  return (
    <div className="kbp-state">
      <div className="kbp-empty-title">{title}</div>
      {lines.map((line, i) => (
        <div key={i} className="kbp-empty-line">
          {line}
        </div>
      ))}
    </div>
  );
}

function ErrorView({ message, onRetry }) {
  return (
    <div className="kbp-state kbp-error" role="alert">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" className="kbp-btn" onClick={onRetry}>
          {t('retry')}
        </button>
      ) : null}
    </div>
  );
}

// 401 引导态：横幅形态叠加展示，不清空面板其余已渲染内容（数据通道场景约束）
function AuthBanner({ onRetry }) {
  return (
    <div className="kbp-banner" role="alert">
      <span>{t('authExpiredBanner')}</span>
      {onRetry ? (
        <button type="button" className="kbp-btn" onClick={onRetry}>
          {t('retry')}
        </button>
      ) : null}
    </div>
  );
}

export { AuthBanner, EmptyView, ErrorView, Loading };
