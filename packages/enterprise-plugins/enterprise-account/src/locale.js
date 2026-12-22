/**
 * @file 企业账号身份插件 · locale 接线
 * @desc 宿主 locale 服务（@deepseek-ai/dsh-client-locale）消费面，与 kb-panel 同款：
 *   register + bind 稳定 t；字典源为 locale json 的 panel 段，经 esbuild JSON import 内联。
 *   通道错误文案不在此字典（UI 不展示，与 kb-panel 通道错误边界一致）。
 * @author felix-he
 */
import zhLocale from '../locale/zh.json';
import enLocale from '../locale/en.json';

const NS = 'enterprise-account';

const zh = zhLocale.panel;
const en = enLocale.panel;

let t = (key) => key;

/**
 * 接线宿主 locale（apply 内先于槽位注册）
 * @param {object} ctx client cordis context
 */
function initLocale(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'enterprise-account: dictionaries');
  t = ctx.locale.bind(NS);
}

export { initLocale, t, NS };
