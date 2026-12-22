/**
 * @file 企业插件市场面板 · node 半
 * @desc 面板数据代理腿。通道契约（真机实证，kb-panel 同款）：宿主 Connection Fetch 路由——
 *   ctx.connection.fetch.register({ path: '/api/market-panel', methods: ['POST'], ... })，
 *   官方 dsh-api-session-controller 的 /api/file 同款先例（exact Fetch route）。
 *   rpc.handle 前缀通道在宿主包内存在 fiber 语境缺陷：register 内 owner（connection 插件 ctx，
 *   inject 仅 credentials）取 webServer 必抛 "cannot get property webServer without inject"，
 *   消费者侧任何 inject/动态注入声明均无法影响该 owner。fetch.register 仅操作 connection
 *   服务内部路由表（不经 owner.webServer），且自动继承 /api 前缀层的 admit 认证与
 *   Host/Origin fence——认证面与 /api 一致。effect-scoped 注册（插件卸载自动撤销）。
 *   目录浏览零凭据（匿名），node 半仅做通道网关 + 域层转发（browseMarket），
 *   不重复实现目录拉取/状态判据/孤儿探测。
 * @author felix-he
 */
import { createMarketHandler, marketGateway } from './endpoints.js';

// inject 声明（cordis v4 服务注入契约，kb-panel 同形态）：
// apply 访问 ctx.connection（宿主 RPC 服务）→ 必须显式声明，否则 apply 时为 undefined
const inject = ['connection'];
const name = 'market-panel';

function apply(ctx) {
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/market-panel',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => marketGateway(request, createMarketHandler()),
      }),
    'market-panel: /api/market-panel',
  );
}

export { apply, inject, name };
