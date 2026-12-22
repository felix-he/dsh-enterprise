/**
 * @file 企业 KB 面板插件 · node 半
 * @desc 面板数据代理腿。通道契约（真机实证）：宿主 Connection Fetch 路由——
 *   ctx.connection.fetch.register({ path: '/api/kb-panel', methods: ['POST'], ... })，
 *   官方 dsh-api-session-controller 的 /api/file 同款先例（exact Fetch route）。
 *   rpc.handle 前缀通道在宿主包内存在 fiber 语境缺陷：register 内 owner（connection 插件 ctx，
 *   inject 仅 credentials）取 webServer 必抛 "cannot get property webServer without inject"，
 *   消费者侧任何 inject/动态注入声明均无法影响该 owner（真机实证，官方包内亦无 rpc.handle
 *   调用先例）。fetch.register 仅操作 connection 服务内部路由表（不经 owner.webServer），且自动
 *   继承 /api 前缀层的 admit 认证与 Host/Origin fence——认证面与 /api 一致。
 *   KCT 不跨越通道（client 半零凭据，一切经本代理腿）；effect-scoped 注册（插件卸载自动撤销）。
 *   挂载形态：root insert（对齐 ui-brand；builder 默认）
 * @author felix-he
 */
import { createKbHandler, kbGateway } from './endpoints.js';

// inject 声明（cordis v4 服务注入契约，kb-tools inject: ['tools'] 同形态）：
// apply 访问 ctx.connection（宿主 RPC 服务）→ 必须显式声明，否则 apply 时为 undefined
const inject = ['connection'];
const name = 'kb-panel';

function apply(ctx) {
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/kb-panel',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => kbGateway(request, createKbHandler()),
      }),
    'kb-panel: /api/kb-panel',
  );
}

export { apply, inject, name };
