# trim-profile.json 结构说明

装配包内的结构裁剪声明。构建时烙进装配包，不在治理端在线修改。`agent-default-model` 不属于本文件，由模型配置下发。

- `version`：配置版本（整数，随配置演进自增）
- `patches[]`：裁剪条目
  - `id`：配置树行 id（`--dump-config` 输出的条目标识）
  - `action: "disable"`：整行禁用
  - `action: "config"`：config 覆盖（`config` 为**扁平标量对象**——值限 string / number / boolean / null，不支持嵌套；该约束为零依赖 YAML 序列化的边界，引入 YAML 库时解除）

值的两条转译约定：

- 字符串值以 `!!js ` 开头 = Cordis patch 原生 JS 表达式，序列化时裸输出不求值（如 `"!!js process.env.DSH_CLIENT_VERSION"`）
- 字符串值中的 `${KEY}` = 构建期占位符，由 `resolveTrimPlaceholders()` 以构建环境变量替换（当前支持 `SERVER_URL`——企业 server 对外基址）

条目以 `docs/04-系统架构.md` 结构裁剪为准。`agent-default-model` 不写在本文件。

v9（默认模型移出结构裁剪）：

- 去掉 `agent-default-model` 条目；默认模型改由模型配置下发（同步时整段写入 desktop `cordis.patch.yml`），不属于装配包内的 `trim-profile.json`

v8（卸掉等不到 `accountUi` 的通知插件）：

- 同时 `disable` `ui-account-notifications`。它的客户端 `inject` 含 `accountUi`，该服务只由 `ui-settings-account` 提供；提供方禁用后，下游会留在客户端启动图里一直 pending，内置插件页报 `waiting for activation`。企业插件不提供 `accountUi`，也不占用 `settings.launcher.notifications`
- `account-controller` 保持启用，约束与 v7 相同
- 菜单仍只由 `ui-settings-account` 的 `disable` 卸掉

v7（保留账号 API，已被 v8 取代）：

- `account-controller` 保持启用。桌面主进程开窗前必调 `POST /api/account/getState`（`apps/desktop` welcome `read()`）；该行禁用时网关非 2xx，主进程抛 `desktop welcome: Web request failed` 且窗口不出现
- 菜单仍只由 `ui-settings-account` 的 `disable` 卸掉

v6（卸官方账号菜单，开窗失败，已被 v7 取代）：

- 曾同时 `disable` `ui-settings-account` 与 `account-controller`。后者拆掉欢迎流程依赖的账号 Remote，桌面无法进入
- `ui-settings-account` 的 disable 保留：侧栏 `settings.launcher` 空位，壳回退为齿轮「设置」
- `deepseek-account` 未禁用——产品遥测 Host 依赖；`llm-deepseek-account` 仍禁用

v5（遥测收编）：

- 移除 `product-analytics` 禁用——桌面 bundle 默认启用产品使用埋点（事件面：页面曝光/消息提交/模型切换/插件安装等；公共字段 device_id/user_id/os_version/app_version；不含提示词/回答/凭证）
- 新增 `desktop-product-telemetry` config 覆盖——官方 OTel 端点收编为企业 server（`endpoint: ${SERVER_URL}/api/telemetry/otlp`）；该行必须重述官方组合全部 config 字段（patch config 整体替换语义）；未覆盖时端点回落 `DSH_PRODUCT_ANALYTICS_OTLP_URL` 环境变量，env 缺失则流向官方生产 collector（隐私红线，故必须固化）
- `session-telemetry-otel` 维持禁用——会话内容级上报（FEEDBACK_ONLY 用户授权语义），企业 v1 不开（信任模型：审计尽力上报指产品使用遥测，非会话内容）
