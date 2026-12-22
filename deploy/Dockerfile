# 生产镜像分两段：构建段安装全部依赖并编译，运行段只保留进程要加载的编译结果、
# 生产依赖，以及服务器上封装安装包时要读的源码和资产。
# 构建上下文是仓库根。开始前在 Windows 上执行 packages/client-shell/host/build.ps1，
# 让 packages/client-shell/host/host.exe 与 .src-stamp 出现在上下文里（两者都不入库）。
# 构建机要能访问 cdn.npmmirror.com/binaries/node（Windows node.exe）与 registry.npmmirror.com（npm 包）。
FROM node:24-bookworm-slim AS build

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true \
    COREPACK_NPM_REGISTRY=https://registry.npmmirror.com \
    npm_config_registry=https://registry.npmmirror.com

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@11.7.0 --activate

WORKDIR /opt/dsh-enterprise

# 不随业务源码变更，避免后续安装层因 COPY . . 失效而无法缓存。
RUN set -eu; \
  VER="$(node -p process.versions.node)"; \
  mkdir -p /opt/dsh-enterprise/win-node; \
  curl -fsSL "https://cdn.npmmirror.com/binaries/node/v${VER}/node-v${VER}-win-x64.zip" -o /tmp/node-win.zip; \
  unzip -j /tmp/node-win.zip "node-v${VER}-win-x64/node.exe" -d /opt/dsh-enterprise/win-node; \
  rm /tmp/node-win.zip; \
  node -e "const fs=require('node:fs'); const b=fs.readFileSync('/opt/dsh-enterprise/win-node/node.exe'); if (b.length<2 || b.readUInt16LE(0)!==0x5a4d) { console.error('下载到的 node.exe 不是 PE'); process.exit(1); }"

# 仅拷 lockfile 与 package 清单，业务源码变更不使安装层失效。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/client-shell/package.json ./packages/client-shell/
COPY packages/cloud-host/package.json ./packages/cloud-host/
COPY packages/console-next/package.json ./packages/console-next/
COPY packages/enterprise-plugins/package.json ./packages/enterprise-plugins/
COPY packages/server/package.json ./packages/server/
COPY packages/shared/package.json ./packages/shared/

# 插件客户端构建依赖不入库。版本与 DEVELOPMENT.md 的安装命令一致，升版本时两边一起改。
RUN npm install --prefix .kb-build-deps \
  esbuild@0.25.4 \
  react-markdown@10.1.0 \
  remark-gfm@4.0.1 \
  @flowershow/remark-wiki-link@3.4.0

RUN pnpm install --frozen-lockfile

COPY . .

RUN node packages/client-shell/host/source-stamp.mjs --check
RUN pnpm --filter @dsh-enterprise/shared exec tsc -p tsconfig.build.json \
  && cp packages/shared/src/extension-pack.js packages/shared/dist/extension-pack.js
RUN pnpm --filter @dsh-enterprise/cloud-host exec tsc -p tsconfig.build.json
RUN pnpm --filter @dsh-enterprise/server exec tsc -p tsconfig.build.json
RUN pnpm --filter @dsh-enterprise/console-next build
RUN pnpm plugins:build
RUN node packages/client-shell/web/build.mjs
RUN pnpm --filter @dsh-enterprise/server exec tsx scripts/record-gui-fingerprints.ts
RUN node deploy/use-dist-exports.mjs
RUN pnpm --filter @dsh-enterprise/server --prod deploy --legacy /opt/deploy/server
RUN rm -rf packages/*/node_modules

FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    SERVER_HOST=0.0.0.0 \
    SERVER_PORT=3000 \
    DATA_DIR=/var/lib/dsh-enterprise/data \
    SIGNING_KEY_PATH=/etc/dsh-enterprise/keys/signing.pem

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/dsh-enterprise

# 依赖树留在 deploy 目录里。里面的符号链接指向该目录，不能把 node_modules 挪走。
COPY --from=build /opt/deploy/server/node_modules /opt/deploy/server/node_modules
RUN ln -s /opt/deploy/server/node_modules /opt/dsh-enterprise/node_modules \
  && node --input-type=module -e "await import('fastify'); await import('@dsh-enterprise/shared'); await import('esbuild'); await import('postject');"
COPY --from=build /opt/dsh-enterprise/package.json ./package.json
COPY --from=build /opt/dsh-enterprise/packages/server/package.json ./packages/server/package.json
COPY --from=build /opt/dsh-enterprise/packages/server/dist ./packages/server/dist
COPY --from=build /opt/dsh-enterprise/packages/server/drizzle ./packages/server/drizzle
COPY --from=build /opt/dsh-enterprise/packages/server/config ./packages/server/config
COPY --from=build /opt/dsh-enterprise/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /opt/dsh-enterprise/packages/shared/dist ./packages/shared/dist
COPY --from=build /opt/dsh-enterprise/packages/shared/src ./packages/shared/src
COPY --from=build /opt/dsh-enterprise/packages/cloud-host/package.json ./packages/cloud-host/package.json
COPY --from=build /opt/dsh-enterprise/packages/cloud-host/dist ./packages/cloud-host/dist
COPY --from=build /opt/dsh-enterprise/packages/console-next/dist ./packages/console-next/dist
COPY --from=build /opt/dsh-enterprise/packages/client-shell/package.json ./packages/client-shell/package.json
COPY --from=build /opt/dsh-enterprise/packages/client-shell/src ./packages/client-shell/src
COPY --from=build /opt/dsh-enterprise/packages/client-shell/host ./packages/client-shell/host
COPY --from=build /opt/dsh-enterprise/packages/client-shell/web ./packages/client-shell/web
COPY --from=build /opt/dsh-enterprise/packages/enterprise-plugins ./packages/enterprise-plugins
COPY --from=build /opt/dsh-enterprise/win-node ./win-node
COPY --from=build /opt/dsh-enterprise/.kb-build-deps ./.kb-build-deps
COPY --from=build /opt/dsh-enterprise/deploy/entrypoint.mjs ./deploy/entrypoint.mjs

EXPOSE 3000

ENTRYPOINT ["node", "deploy/entrypoint.mjs"]
