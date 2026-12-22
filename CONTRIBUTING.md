# 贡献指南

先读 [README](README.md) 了解产品边界，再读 [开发说明](docs/development.md) 把环境跑起来。产品结论以 [需求基线](docs/02-需求基线.md) 和 [系统架构](docs/04-系统架构.md) 为准。

## 开发约定

1. 从需求、模块边界和调用链找原因，改根源。不要用补丁、硬编码或绕过问题逻辑。
2. 功能改动先开分支，不直接改默认分支。
3. 提交说明用 `type(scope): subject`。
4. 架构先定，走通优先。接口可以预留扩展，不为假想需求提前实现。
5. 改 patch 和 YAML 用 Node，保持 LF。
6. 凭据不进 patch、命令行、会话事件、标准输出或审计明细。
7. 第三方插件用官方 `dsh plugin` 或桌面自带的包管理器，不要用独立的 pnpm、npm 写 profile。

更完整的工程约束见 [工程纪律](docs/06-工程纪律.md)。源码注释约定见 [注释规范](docs/code-style/comment-standard.md)。

## 提交前

在仓库根目录执行：

```sh
pnpm check
pnpm lint
pnpm test
```

改了治理端界面时，再跑 `pnpm lint:console`。依赖真实数据库的 `pnpm verify:*` 在本机有 PostgreSQL 时再跑。

## 文档

对外文档只写当前结论、约束和用法。不要把客户方案、报价、内部排期或本机路径写进仓库。
