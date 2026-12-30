# 贡献指南

[English](CONTRIBUTING.md) | 简体中文

先读 [README](README.zh-CN.md) 了解产品边界，再读 [开发说明](DEVELOPMENT.zh-CN.md) 把环境跑起来。

## 开发约定

1. 从需求、模块边界和调用链找原因，改根源。不要用补丁、硬编码或绕过问题逻辑。
2. 功能改动先开分支，不直接改默认分支。
3. 提交说明用 `type(scope): subject`。
4. 架构先定，走通优先。接口可以预留扩展，不为假想需求提前实现。
5. 改 patch 和 YAML 用 Node，保持 LF。
6. 凭据不进 patch、命令行、会话事件、标准输出或审计明细。
7. 第三方插件用官方 `dsh plugin` 或桌面自带的包管理器，不要用独立的 pnpm、npm 写 profile。

源码注释沿用现有文件头：`@file`、`@desc`、`@author`。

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

仓库发行版本写在根目录 `package.json`，变更记入 [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)。发布时打 `v` 开头的 tag，例如 `v0.1.0`。
