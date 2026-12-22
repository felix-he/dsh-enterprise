# DSH 客户端插件 · 外观随动规范

> 适用：`packages/enterprise-plugins` 下挂入 DSH Web / 桌面 `main` 等槽位的 React client 半插件。  
> 权威来源以 DSH 上游为准：[Web UI 样式（中文）](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/web-styling.zh.md)、[`dsh-client-ui-theme`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-theme/README.zh.md)、[`dsh-client-ui-layout`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-layout/README.zh.md)。

## 机制

| 层级 | 职责 |
|------|------|
| `ui-theme` | 定义 `--dsw-*` 静态色阶与 `--dsw-alias-*` 语义别名；用户在 **设置 → 通用 → 外观** 选择 `light` / `dark` / `system` |
| `ui-layout` | 将主题快照写到文档：`html { color-scheme }`、`body[data-ds-dark-theme]`、body 上的别名变量 |
| 企业 client 插件 | 样式中只 **引用** 官方语义令牌；不维护第二套主题、不写明暗选择器 |

桌面与浏览器共用同一 Web Client，插件挂在 `body` 子树内时，宿主切换外观后 **CSS 变量自动继承**，无需 `inject: ['theme']`（除非 JS 逻辑需要读当前快照）。

## 必须遵守

1. **只用官方 `--dsw-alias-*` 名称**（定义见上游 `packages/client/ui-theme/src/styles/design-platform.css`）。禁止使用本仓库早期的 `--dsw-alias-color-*` 虚构别名——宿主未定义时会长期落在浅色回退值上，深色模式下表现为「不跟主题」。
2. **禁止**在插件 CSS 中写 `body[data-ds-dark-theme]`、`prefers-color-scheme`、`data-dsw-theme` 等主题分支。
3. **禁止**在插件内提供单独的外观开关；与宿主 **外观** 设置单一事实源。
4. **颜色走 CSS**：`var(--dsw-alias-…)`；避免在样式中写死 `#fff` / `rgb(...)`（蒙层除外应使用 `--dsw-alias-bg-mask-*`）。
5. **图标 / 描边** 需要随主题时优先 `currentColor` 或语义令牌，不复制静态色板。
6. 中性分割线优先 `var(--dsh-hairline-width, 1px) solid var(--dsw-alias-border-l2)`（与宿主发丝线一致）。
7. 模态遮罩使用 `var(--dsw-alias-bg-mask-3)`（或按层次选用 `mask-1` / `mask-2`），勿手写半透明黑。
8. 可选：`ctx.theme` 仅当 React 必须在 JS 中区分明暗时使用；常规面板不必 `inject theme`。

## 常用语义映射（企业插件移植）

早期原型 / `kb-panel` 等仍可能使用左列别名，迁移时按下表替换：

| 旧名（勿再使用） | 官方语义令牌 | 典型用途 |
|------------------|--------------|----------|
| `--dsw-alias-color-bg-primary` | `--dsw-alias-bg-base` | 面板根背景 |
| `--dsw-alias-color-bg-secondary` | `--dsw-alias-bg-layer-2` | 次级表面、徽标底 |
| （列表行 hover / 选中底） | `--dsw-alias-interactive-bg-hover-solid` | 卡片 hover；勿用 `bg-overlay`（深色下过亮） |
| （输入框、卡片内底） | `--dsw-alias-bg-layer-1` | 与底栏同层的控件底 |
| `--dsw-alias-color-text-primary` | `--dsw-alias-label-primary` | 标题、正文 |
| `--dsw-alias-color-text-secondary` | `--dsw-alias-label-secondary` | 次要文案 |
| （占位符） | `--dsw-alias-label-tertiary` | `::placeholder` |
| `--dsw-alias-color-border` | `--dsw-alias-border-l2` | 中性边框 |
| `--dsw-alias-color-primary` | `--dsw-alias-state-business-primary` | 品牌强调、链接态按钮 |
| `--dsw-alias-color-primary-bg` | `--dsw-alias-state-business-tertiary` | 强调底、chip |
| `--dsw-alias-color-warning` | `--dsw-alias-state-warn-label` | 警示文案 |
| `--dsw-alias-color-warning-bg` | `--dsw-alias-state-warn-tertiary` | 警示底 |
| `--dsw-alias-color-danger` | `--dsw-alias-state-error-primary` | 错误 |
| 实心主按钮字色 `#fff` | `--dsw-alias-label-primary-foreground` | 主色底上的文字 |
| 焦点环 | `var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))` | `:focus-visible` |

弹层可叠加 `box-shadow: var(--dsw-elevation-prominent)`；完整 elevation 规则见上游 web-styling「高层级表面」章节。

## 参考实现

- **已对齐官方令牌**：`market-panel/src/components/panel-css.js`（`mkt-` 前缀）、`kb-panel/src/components/panel-css.js`（`kbp-` 前缀）；均由对应 `Panel` 的 `StyleInjector` 注入。
- **离线原型**：`docs/design/market-panel/index.html` 内 `--dsw-alias-color-*` 仅为浏览器预览夹具，**不是**宿主契约；真机以本文与上游 `design-platform.css` 为准。

## 验收

1. 企业桌面打开插件面板，在 **设置 → 通用 → 外观** 切换浅色 / 深色，面板背景、文字、边框、警示色应同步变化。
2. 选择 **跟随系统** 时，改 OS 深浅色后应随宿主刷新（`ui-theme` 解析 `system`）。
3. DevTools：切换外观时 `body` 出现或移除 `data-ds-dark-theme`，面板元素 computed 样式中的 `--dsw-alias-label-primary` 等随 `body` 变化，而非固定回退十六进制。

## 延伸阅读

- [Web Client Slots](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/slots)（插件 UI 注册方式）
- 企业装载：`docs/dsh-扩展装载机制.md`
