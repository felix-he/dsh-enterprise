/**
 * @file 企业账号身份插件 · node 半
 * @desc 只读 DSH_HOME 身份快照，经 Connection Fetch 暴露给 client 半（settings.launcher）。
 * @author felix-he
 */
import { createEnterpriseAccountHandler, enterpriseAccountGateway } from './endpoints.js';

const inject = ['connection'];
const name = 'enterprise-account';

function apply(ctx) {
  const handler = createEnterpriseAccountHandler();
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: '/api/enterprise-account',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => enterpriseAccountGateway(request, handler),
      }),
    'enterprise-account: /api/enterprise-account',
  );
}

export { apply, inject, name };
