# 开发说明

[English](DEVELOPMENT.md) | 简体中文

命令在仓库根目录执行。生产部署见 [deploy/README.zh-CN.md](deploy/README.zh-CN.md)。

## 准备

Node.js 24 或以上，pnpm 11.7.0，PostgreSQL 16。复制 `.env.example` 为 `.env` 并填写。

内部研发文档不在本仓库。有权限时把内部文档仓检出到仓库根目录的 `docs/`。公开仓忽略该目录。

```sh
corepack enable pnpm
pnpm install
# 生成装配包签名密钥，写入 keys/。不入库。
pnpm keys:generate
# 建表。可重复执行。
pnpm --filter @dsh-enterprise/server exec tsx scripts/apply-migrations.ts
# 创建管理员。用户名已存在则跳过。
pnpm --filter @dsh-enterprise/server db:seed
```

`pnpm keys:generate` 写出的是开发密钥。仓库里的 `packages/client-shell/src/assets/public.pem` 与这套开发公钥对应。生产环境必须另行生成。

## 启动

```sh
# 同时启动接口和治理端。
pnpm dev
```

|          |                                |
| -------- | ------------------------------ |
| 接口     | http://127.0.0.1:3000          |
| 健康检查 | http://127.0.0.1:3000/health   |
| 治理端   | http://127.0.0.1:5173/console/ |

分开启动时先 `pnpm dev:server`，再 `pnpm dev:console`。治理端构建或更新后重启接口，http://127.0.0.1:3000/ 才会打开治理端。

## 监督进程

只在 Linux 上跑。`.env` 按示例填写 `CLOUD_HOST_TOKEN`、`CLOUD_HOST_BROWSER_HOST`。分机再填 `CLOUD_HOST_LISTEN_HOST`、`CLOUD_HOST_CONTROL_PLANE_URL`。

```sh
# 构建云 home 底镜像。监督进程使用本地标签，不读仓库地址。
docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
# 启动监督进程。不会自动开通账号。
pnpm dev:cloud-host
```

在治理端「云端」页开通。

## 官方桌面

1. 打开 <https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml>，下载其中 `path` 的安装包并安装。
2. 安装目录用 `%LOCALAPPDATA%\Programs\DeepSeek Harness` 或 `C:\Program Files\DeepSeek Harness`。其他目录要自己填 `config.json`。

## 登录

用户名和密码用 `.env` 的管理员。下面的 `admin` 与示例一致，改过就换掉。

```sh
# 第一次会写下 ~/.dsh-enterprise/config.json 并退出。
pnpm --filter @dsh-enterprise/client-shell dev login -u admin
```

核对 `~/.dsh-enterprise/config.json`：`serverUrl` 为 `http://127.0.0.1:3000`，`desktopExePath` 和 `desktopRuntimeJson` 指向安装目录。后两项为空就删掉该文件，装好桌面后重做。再执行一次登录，输入密码，直到打印「登录成功」。

换一套本机数据时设置 `DSH_ENT_DIR`。

## 装配包

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

治理端「桌面安装包」纳入官方最新版，发布为当前下发。没有 `ENTERPRISE_SERVER_URL` 时封装会被拒绝。

```sh
# 装配包编译侧边栏界面用的依赖，放在 .kb-build-deps/，不入库。
# @flowershow/remark-wiki-link 固定 3.4.0：更高版本没有 dist，知识库界面构建会失败。
npm install --prefix .kb-build-deps esbuild@0.25.4 react-markdown@10.1.0 remark-gfm@4.0.1 @flowershow/remark-wiki-link@3.4.0
# <当前下发版本> 换成治理端「桌面安装包」里当前下发的版本号。
pnpm plugins:pack -- --desktop-version <当前下发版本>
```

把终端打印的 tar 上传到治理端「装配包」页。生产环境可在治理端点「生成装配包」。

## 本机桌面

```sh
# 下载装配包到企业桌面。服务器上还没有装配包时会失败。
pnpm --filter @dsh-enterprise/client-shell dev sync
# 打开官方桌面，使用企业 home。
pnpm --filter @dsh-enterprise/client-shell dev start
```

```sh
# 从已发布专家复制个人副本。<presetId> 换成治理端里的专家标识。
pnpm --filter @dsh-enterprise/client-shell dev copy <presetId>
```

## 改插件

```sh
# 构建并写入本机企业桌面。home 里还没有这些插件目录时会失败，先执行上面的 sync。
pnpm plugins:dev-home
# 先完全退出正在运行的桌面。不要接着 sync，同步会盖掉刚写入的文件。
pnpm --filter @dsh-enterprise/client-shell dev start
```

发给所有人时重新 `plugins:pack` 并上传。

```sh
# 只编译界面，不写入桌面。
pnpm plugins:build
```

治理端登记装配包后，员工同步即可拿到新内容。

## 改专家

在本机 DSH 预设里写。包根要有 `package.json`（含 `dsh.bundle`）、`cordis.patch.yml`、`skills/`。

- 企业桌面里用发布专家提交。
- 或用机器 token 调 `POST /api/presets/:presetId/versions`。草稿在治理端发布后才下发。

## 检查

```sh
pnpm check
pnpm lint
pnpm test
pnpm build
```

下面的验收连接真实数据库。`verify:artifact-sync` 和 `verify:governance` 不要同时跑。`verify:kb` 需要本机已有 vault `obsidian-kb`，或设置 `KB_VERIFY_SOURCE_DIR` 指向一份含 markdown 的笔记库。

```sh
# 登录、机器登记、专家上报、权益清单、会话撤销
pnpm verify:control-plane
# 装配包构建、登记、sync 物化、篡改拒绝、版本守卫
pnpm verify:artifact-sync
# 发布与禁用、账号、个人副本、治理端托管
pnpm verify:governance
# 专家提交通道
pnpm verify:preset-submit
# 插件市场
pnpm verify:extension-market
# 桌面安装包
pnpm verify:desktop-packages
# 知识库
pnpm verify:kb
# 装配包透视
pnpm verify:artifact-visibility
```

本机有官方桌面时再跑。没有安装会跳过。

```sh
# 桌面客户端配置契约诊断
pnpm contract:dump-config
# 本机 app-update.yml 是否指向企业升级源
pnpm contract:desktop-update
```

## 构建镜像

在有源码的 Linux 上。先在 Windows 生成宿主程序，再把 `host.exe` 和 `.src-stamp` 放进源码树。两者缺失或与源码不一致时，构建会停。

```powershell
powershell -File packages/client-shell/host/build.ps1
```

```sh
# 从源码构建后端和监督进程。
docker compose build server cloud-host
# 云 home 底镜像不是编排服务，单独构建。
docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
```

如果要把镜像推到自己的仓库，给上述镜像打上仓库标签后再 `docker compose push`。换已批准的桌面版本不用重建云 home 底镜像。
