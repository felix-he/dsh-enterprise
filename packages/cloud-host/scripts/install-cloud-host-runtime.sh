#!/usr/bin/env sh
# 在 Linux 容器里把指定版本的 @deepseek-ai/dsh 装进云 home 运行时目录。
# 不要在 Windows 宿主的 Node 里安装，否则依赖对不上容器里的 Linux。
# 参数 1：宿主机运行时根目录（没有会创建）；产物写入 <根>/<版本>/，容器只读挂载该版本子目录。
# 参数 2：@deepseek-ai/dsh 的版本，须与治理端已批准的桌面版本一致。
# 部署机没有源码时，按 deploy/README.md 里的 docker run 做，不依赖本脚本。
set -eu
RUNTIME_ROOT="${1:-}"
VERSION="${2:-}"
IMAGE="dsh-enterprise-cloud-home:node24"
if [ -z "$RUNTIME_ROOT" ] || [ -z "$VERSION" ]; then
  echo "usage: $0 <runtime-root-dir> <npm-version>" >&2
  echo "example: $0 ./data/cloud-host/runtime 0.2.2-rc.5" >&2
  exit 1
fi
RUNTIME_DIR="$RUNTIME_ROOT/$VERSION"
mkdir -p "$RUNTIME_DIR"
docker run --rm \
  -v "$RUNTIME_DIR:/opt/dsh-runtime" \
  -w /opt/dsh-runtime \
  "$IMAGE" \
  sh -c "npm install @deepseek-ai/dsh@${VERSION}"
