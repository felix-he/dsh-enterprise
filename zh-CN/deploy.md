# 生产部署

[English](../deploy/README.md) | 简体中文

把 `docker-compose.yml` 和 `deploy/` 放到 Linux 上。下面的命令在含 `docker-compose.yml` 的目录执行。默认从源码构建。PostgreSQL 用编排里的容器。

如果已经把镜像推到自己的仓库，设置 `DSH_SERVER_IMAGE`、`DSH_CLOUD_HOST_IMAGE`、`DSH_POSTGRES_IMAGE` 后再拉取。

## 第一次

1. 开发机执行 `pnpm keys:generate`。生产环境不要沿用开发密钥，另行生成后把这两个文件拷到生产机，私钥 `chmod 600`：

   ```text
   /etc/dsh-enterprise/keys/signing.pem
   /etc/dsh-enterprise/keys/signing.pub.pem
   ```

2. 准备目录和口令。已有 `/etc/dsh-enterprise/env` 时不要覆盖，按文件里的注释改完再启动。示例里的地址和口令必须改掉。

   ```sh
   mkdir -p /etc/dsh-enterprise/keys /var/lib/dsh-enterprise/data /var/lib/dsh-enterprise/postgres /var/lib/dsh-enterprise/cloud-host
   # 数据库容器里的 postgres 用户是 999。
   chown 999:999 /var/lib/dsh-enterprise/postgres
   install -m 600 deploy/env.example /etc/dsh-enterprise/env
   ```

3. 构建镜像并启动。构建机需要源码；Windows 宿主程序要先在 Windows 上生成，见 [开发说明](DEVELOPMENT.md)。

   ```sh
   docker compose build server cloud-host
   docker compose up -d
   docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
   ```

   没有源码、只拉已有镜像时：

   ```sh
   docker compose pull
   docker compose up -d
   ```

   这时还要把云 home 底镜像准备成监督进程使用的本地标签 `dsh-enterprise-cloud-home:node24`。

在治理端「云端」页开通账号。

| 用途     | 地址                                                |
| -------- | --------------------------------------------------- |
| 治理端   | `http://<局域网 IP>:3000/console/`                  |
| 健康检查 | `http://<局域网 IP>:3000/health`                    |
| 数据库   | `<局域网 IP>:5433`，用户 `dsh`，库 `dsh_enterprise` |
| 监督进程 | `<局域网 IP>:3921`                                  |
| 云 home  | `<局域网 IP>:18080` 起                              |

数据库端口发布在全部网卡上，口令是唯一门槛。不要把这套编排直接暴露到公网。

## 更新

从源码更新时重新 `docker compose build` 再 `up -d`。只拉镜像时不要加 `--build`。不要省略服务名，否则会把数据库镜像再处理一次。

```sh
# 只更新后端。数据目录保留，迁移在启动时执行。
docker compose pull server
docker compose up -d server
```

只更新监督进程时，把 `server` 换成 `cloud-host`。两个都更新时写成 `server cloud-host`。

云 home 底镜像有变时再构建或拉取，并保持本地标签 `dsh-enterprise-cloud-home:node24`。换已批准的桌面版本不用换这只镜像。

## 重装云端运行时

`<版本>` 用治理端已批准的桌面版本。在云 home 镜像里安装，不要在宿主机上 `npm install`。不要删除仍被账号容器挂着的旧版本目录。

```sh
mkdir -p /var/lib/dsh-enterprise/cloud-host/runtime/<版本>
docker run --rm \
  -v /var/lib/dsh-enterprise/cloud-host/runtime/<版本>:/opt/dsh-runtime \
  -w /opt/dsh-runtime \
  dsh-enterprise-cloud-home:node24 \
  sh -c "npm install @deepseek-ai/dsh@<版本>"
```

第一次在这台机器打出的企业安装包，在一台 Windows 员工机安装并登录。
