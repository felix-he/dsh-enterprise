# DSH 扩展装载机制

一个扩展放在盘上哪里、怎么注册、什么时候进会话。桌面物化见 [系统架构](04-系统架构.md)。

专家是 preset。插件是进装载器的 npm 包。技能是 `SKILL.md`。专家是组合包：人格、包内技能，以及可选的包内插件。

## 四个装载面

| 面 | 读什么 | 回答什么 | 何时生效 |
|---|---|---|---|
| 解析锚 | profile `package.json` 的 `dependencies`，加上 `node_modules` 实体 | 包找不找得到 | 启动 |
| 专家清单 | 同文件 `dsh.profile.bundles` | 按专家形态挂载 | 启动 |
| 插件名册 | `cordis.patch.yml` 的 `- insert:`，或包内自声明 | 按插件形态装载 | 启动 |
| 技能目录 | 五层技能根 | `SKILL.md` 进会话 | 常驻，改了就生效 |

纯专家只走 bundles。纯插件只走 insert。发布专家两条都走。技能不经过包解析。

依赖行在、激活声明在、磁盘上却没有实体，启动时 `MODULE_NOT_FOUND`，装载器吞掉，界面没有报错。

## 专家

包根：`package.json`（`dsh.bundle` 指向 patch）、`cordis.patch.yml`（注册 `@deepseek-ai/dsh-agent-preset` 的 insert 不能删）、`skills/`。

| 来源 | 位置 | 注册 |
|---|---|---|
| 官方 | app.asar，home 不落盘 | 官方 bundles |
| 发布专家 | 装配包 `enterprise/presets/enterprise-publish`，junction 到 desktop `node_modules/@local/enterprise-publish` | 随套件写入依赖、bundles 和 junction。全员一份，不按账号下载 |
| 已发布专家 | `enterprise/presets/<id>` | 读包内 name 作依赖键和 bundles 条目。创造产出 `@local/dsh-<id>-preset`，旧包可能是 `@local/<id>` |
| 个人副本 | `enterprise/presets/<copyId>` | 固定 `@local/<copyId>`，不读包内 name |
| 会话内创造 | `profiles/desktop/node_modules/@local/dsh-<id>-preset` | 官方创造流程直接写入 |

包内 `skills/` 经 `customSkillDirs` 进入技能第三层。发布会话里的提交指引技能走这条路，专家没装上就看不见。

## 插件

要过两关：依赖行加实体找得到，insert 被点名。企业套件的 insert 由同步写入 desktop `cordis.patch.yml`；第三方用包内自声明，profile 根不必再写 insert，除非要覆盖配置。

| 来源 | 位置 | 谁写激活行 |
|---|---|---|
| 官方 | app.asar | 官方 bundle 的 patch |
| 企业套件 | `enterprise/plugins/<名>`，junction 到 `@local/<名>` | 同步写入。源码 `package.json` 的 name、insert 的 name、client load id 都是 `@local/<目录名>`。不一致就拒绝装入，同步不改名 |
| 第三方 | profile `node_modules` | 包内 `dsh.bundle.patch` |

插件在桌面进程启动时装载。同进程里新开会话不会装上刚装的插件，要完全退出再开。`apply` 失败被吞掉，界面没有弹窗。

安装走 `dsh plugin --profile desktop add`，用桌面自带 pnpm，会跟桌面的镜像源。不要用外面的 pnpm 或 npm。喂给官方通道的 tar 必须是 npm pack 那种带 `package/` 前缀的；多包家族要在主包 `bundleDependencies` 里声明，并把关联包放进 `package/node_modules/`。

带界面的套件插件，外观约定见 [桌面 client 主题](code-style/dsh-client-theme.md)。槽位不要裸调 `slots.register`，跟官方一样走 `ctx.effect` 再 `slots.inject`，否则 web 启动会直接失败，控制台没有报错。

## 技能

只认目录和文件形状。只扫根下直属一层：`<name>/SKILL.md` 或平铺 `<name>.md`。frontmatter 要有 kebab-case 的 `name` 和 `description`。

| 远近 | 层 | 位置 |
|---|---|---|
| 近 | 项目 | `<项目根>/.dsh/skills` |
|  | 项目 agent | `<项目根>/.agents/skills` |
|  | 专家携带 | `customSkillDirs`，一般是专家包内 `skills/` |
|  | 用户 | `$DSH_HOME/skills`，市场技能装在这里 |
| 远 | 跨 agent | `~/.agents/skills` |

同名时近的盖住远的，没有任何提示。市场技能和用户自建都落在用户层，装上立刻能用。企业套件在代码里 `ctx.skills.register` 的运行时技能跟插件同生共死。
