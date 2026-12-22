// 企业插件市场面板插件 · client 半入口。
// 源形态（ESM + JSX，构建在 scripts/build.mjs）：构建产物才包 window.__ModuleLoader__.load 工厂包装
// （工厂内 require('react') 取 React，ui-brand/kb-panel 先例），此处直接导出 { inject, apply }。
// client 半零凭据、零直连：一切数据经 '/api/market-panel' 通道（rpc.js）。
// 面板文案双语经宿主 locale 服务（locale.js：register + bind 稳定 t）；侧栏入口 label 传函数
// 态——宿主 sidebar 对 panellist label 逢语言切换重求值（官方 resolveSlotLabel 消费形态）。
// 入口不做就绪门控（区别于 kb-panel 的 KCT 探测）：市场浏览匿名零凭据，无「未授权隐藏入口」
// 语义；serverUrl 缺失/服务不可达在面板内呈现错误态与重试（入口恒可见——市场是全员消费面）。
// 槽位注册经 slots.inject 等待声明生命周期（官方面板先例），不依赖 boot 时序。
import { initRpc } from './rpc.js';
import { initLocale, t } from './locale.js';
import MarketPanel from './components/Panel.jsx';

const inject = ['slots', 'connection', 'locale'];

// 侧栏入口图标：自绘商店/方块拼合 SVG（无二进制资产）；currentColor 跟随宿主主题
function MarketGlyph({ size = 20, active = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={active ? 2.2 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9h16l-1.2 10a2 2 0 0 1-2 1.8H7.2a2 2 0 0 1-2-1.8Z" />
      <path d="M8.5 9V6.5a3.5 3.5 0 0 1 7 0V9" />
      <path d="M9.5 14.5h5M12 12v5" />
    </svg>
  );
}

function apply(ctx) {
  initRpc(ctx);
  // locale 接线先于槽位注册：首渲染即读已注册字典（register/bind 形态见 locale.js 头注）
  initLocale(ctx);
  // 槽位注册走官方 slots.inject 通道（sidebar-terminal 等官方面板先例）：
  // inject 等待声明生命周期——声明已存在则同步注册，否则在 layout 提交 children 声明后注册。
  // 裸 ctx.slots.register 在 boot 期早于 layout 声明时抛
  // "slot \"main\" is not declared"，导致 web boot 审计失败（真机冷启动实测）。
  ctx.effect(
    () =>
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'market' }, MarketPanel),
      ),
    'market-panel: slot main',
  );
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          // label 函数态：宿主 sidebar 经 resolveSlotLabel 调值呈现并订阅语言切换重解
          //（官方 ui-sidebar 同款）——切换即时生效，无需重注册
          { name: 'sidebar.panellist', id: 'market', order: 50, label: () => t('title') },
          MarketGlyph,
        ),
      ),
    'market-panel: slot sidebar.panellist',
  );
}

export { apply, inject };
