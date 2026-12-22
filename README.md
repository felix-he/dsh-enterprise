# DSH Enterprise

面向企业内网的 DeepSeek Harness 控制面。它在官方 DSH 之上管理装配包、专家、插件与技能、账号、知识库授权、模型配置、桌面安装包和按账号运行的云端 home。

本仓库不 fork DSH，也不包含官方桌面安装包。员工侧继续使用官方 DeepSeek Harness；企业启动器负责登录、同步已签名发行物，并拉起官方桌面。

这是独立项目，与 DeepSeek 没有隶属或官方合作关系。

## 能做什么

- **治理端**：发布和撤回装配包，管理专家、插件市场、账号、知识库、模型和桌面版本。
- **企业启动器**：登录控制面，下载并验签装配包，写入企业 home，打开官方桌面。
- **知识库**：正式库只读，投稿进入收件，按账号授权。正文不随装配包下发。
- **云端 home**：在 Linux 上按账号运行 `dsh --profile web`。员工电脑关闭后，已接入的即时通信渠道仍可会话。

桌面是办公室里的主路径。云端是补充形态，不替代官方桌面。

![治理端总览](docs/images/console-overview.png)

## 架构

```text
治理端 / 控制面
  ├─ 企业启动器 → 官方桌面 DSH
  └─ 监督进程 → 按账号的云 home（dsh web）
```

更完整的组件关系见 [系统架构蓝图](docs/系统架构蓝图.md) 和 [系统架构](docs/04-系统架构.md)。术语见 [CONTEXT.md](CONTEXT.md)。

## 运行条件

- Node.js 24 或以上，pnpm 11.7.0
- PostgreSQL 16
- 官方 DeepSeek Harness 桌面（Windows）
- 云端 home 需要 Linux、Docker，以及本仓库构建的云 home 底镜像

当前默认从源码运行。本仓库暂不发布公共容器镜像或安装包。

## 快速开始

```sh
corepack enable pnpm
pnpm install
copy .env.example .env   # Unix 用 cp
pnpm keys:generate
pnpm --filter @dsh-enterprise/server exec tsx scripts/apply-migrations.ts
pnpm --filter @dsh-enterprise/server db:seed
pnpm dev
```

治理端：http://127.0.0.1:5173/console/  
接口：http://127.0.0.1:3000

然后安装官方桌面，用启动器登录并同步。完整步骤见 [开发说明](docs/development.md)。生产部署见 [deploy/README.md](deploy/README.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [开发说明](docs/development.md) | 本机启动、装配包、验收命令 |
| [需求基线](docs/02-需求基线.md) | 产品范围 |
| [系统架构](docs/04-系统架构.md) | 桌面发行链 |
| [知识库](docs/kb/01-需求基线.md) | 授权、检索与投稿 |
| [云端模式](docs/cloud-host/01-云端模式结论.md) | 按账号的云 home |
| [生产部署](deploy/README.md) | Linux 单机编排 |

## 安全

示例口令、开发签名密钥和数据库端口都不能直接用于生产。部署前先读 [SECURITY.md](SECURITY.md)。

## 贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

本仓库使用 [Apache License 2.0](LICENSE)。第三方组件见 [NOTICE](NOTICE)。
