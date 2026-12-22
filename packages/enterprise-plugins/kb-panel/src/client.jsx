// 企业 KB 面板插件 · client 半入口。
// 源形态（ESM + JSX，构建在 scripts/build.mjs）：构建产物才包 window.__ModuleLoader__.load 工厂包装
// （工厂内 require('react') 取 React，ui-brand/mnemon 先例），此处直接导出 { inject, apply }。
// client 半零凭据：不读凭据文件、不直连企业 API，一切经 '/kb' 通道（rpc.js）。
// 面板文案双语经宿主 locale 服务（locale.js：register + bind 稳定 t，market-panel 同款）；
// 侧栏入口 label 传函数态——宿主 sidebar 对 panellist label 逢语言切换重求值。
import { initRpc, kbCall } from './rpc.js';
import { initLocale, t } from './locale.js';
import KbPanel from './components/Panel.jsx';

const inject = ['slots', 'connection', 'locale'];

// 侧栏入口图标：自绘书本/知识库 SVG（无二进制资产）；currentColor 跟随宿主主题
function KbGlyph({ size = 20, active = false }) {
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
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14H6.5A2.5 2.5 0 0 0 4 20.5Z" />
      <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20" />
      <path d="M9 8.5h7M9 12h7M9 15.5h4" />
    </svg>
  );
}

// 入口门控 + 槽位注册时序双修复：
// - 入口门控保留「ready=false（未授权/未 start）→ 入口不可见」语义，经 KCT status 探测
// - 槽位注册走官方 slots.inject 通道（与 market-panel 同形）——声明未就绪时挂起，
//   而非依赖 KCT 探测的异步时序（后者仅收窄竞态窗口，未根治；真机冷启动实证见装载机制文档 §七-9）
function apply(ctx) {
  initRpc(ctx);
  // locale 接线先于槽位注册：首渲染即读已注册字典（register/bind 形态见 locale.js 头注）
  initLocale(ctx);
  let settled = false;
  const register = () => {
    if (settled) return;
    settled = true;
    ctx.effect(
      () =>
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'kb' }, KbPanel)),
      'kb-panel: slot main',
    );
    ctx.effect(
      () =>
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            // label 函数态：宿主 sidebar 经 resolveSlotLabel 调值呈现并订阅语言切换重解
            //（官方 ui-sidebar 同款）——切换即时生效，无需重注册
            { name: 'sidebar.panellist', id: 'kb', order: 40, label: () => t('title') },
            KbGlyph,
          ),
        ),
      'kb-panel: slot sidebar.panellist',
    );
  };
  // 侧栏入口点击由宿主自动 selectPanel('kb')（key 即面板 id），无需自行接线
  kbCall('status', {}).then(
    (r) => {
      if (r.ok && r.value && r.value.ready === false) return; // 未授权/未 start：入口不可见
      register();
    },
    () => register(),
  );
}

export { apply, inject };
