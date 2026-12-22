/**
 * @file 企业知识库面板 · locale 接线
 * @desc 宿主 locale 服务（@deepseek-ai/dsh-client-locale，官方 web 树常驻）的消费面，与
 *   market-panel 同款模式：字典经 ctx.locale.register 以 effect 注册（register 返回
 *   dispose，effect 清理即插件卸载自动撤销）；翻译经 ctx.locale.bind(NS) 取每命名空间
 *   恒等的稳定函数（调用时读活动语言——宿主 slot 渲染条目随 locale revision 订阅在
 *   语言切换时自动重渲染）；插值形态 {param} 为宿主 translate 的替换契约。字典源为
 *   locale/zh.json / en.json 的 panel 段，经 esbuild JSON import 内联进构建产物
 *   （charset utf8 保持中文原文形态，自包含零运行时读取；meta 段为包级双语描述，
 *   不经此通道消费）。翻译边界：面板自有 chrome 文案（加载/空/错误/401 引导/附件
 *   占位/aria）双语；通道错误 message（node 半中文）与文档内容/树名/vault 名为数据
 *   原文直呈不翻译——en 活动语言下这些面保持中文为已声明边界。
 * @author felix-he
 */
import zhLocale from '../locale/zh.json';
import enLocale from '../locale/en.json';

// 字典命名空间（宿主 register 为自由 namespace——market-panel 同款）
const NS = 'kb-panel';

// 面板文案字典（locale json 的 panel 段）
const zh = zhLocale.panel;
const en = enLocale.panel;

// 模块级翻译函数：initLocale 后为 bind 返回的稳定引用。初始占位仅呈 key——面板恒在
// apply 内 init 后才注册槽位，占位不可达；保留模块在构建与导入语境下的可求值性
let t = (key) => key;

/**
 * 接线宿主 locale 服务（apply 内调用，先于槽位注册——首渲染即读已注册字典）
 * @param {object} ctx client cordis context（inject 须含 locale 服务）
 */
function initLocale(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'kb-panel: dictionaries');
  t = ctx.locale.bind(NS);
}

export { initLocale, t, NS };
