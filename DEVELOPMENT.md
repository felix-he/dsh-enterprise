# Development

English | [简体中文](DEVELOPMENT.zh-CN.md)

Run commands from the repository root. For production deployment, see [deploy/README.md](deploy/README.md).

## Prepare

Node.js 24 or later, pnpm 11.7.0, and PostgreSQL 16. Copy `.env.example` to `.env` and fill it in.

Internal R&D documents are not in this repository. If you have access, check out the internal docs repository into `docs/` at the repository root. The public repository ignores that directory.

```sh
corepack enable pnpm
pnpm install
# Generate artifact signing keys into keys/. Not committed.
pnpm keys:generate
# Create tables. Safe to run more than once.
pnpm --filter @dsh-enterprise/server exec tsx scripts/apply-migrations.ts
# Create the administrator. Skips if the username already exists.
pnpm --filter @dsh-enterprise/server db:seed
```

`pnpm keys:generate` writes development keys. `packages/client-shell/src/assets/public.pem` in this repository matches that development public key. Production must generate a separate key pair.

## Start

```sh
# Start the API and the governance console together.
pnpm dev
```

|              |                                |
| ------------ | ------------------------------ |
| API          | http://127.0.0.1:3000          |
| Health check | http://127.0.0.1:3000/health   |
| Console      | http://127.0.0.1:5173/console/ |

To start them separately, run `pnpm dev:server` first, then `pnpm dev:console`. After the console is built or updated, restart the API before http://127.0.0.1:3000/ will open the console.

## Supervisor

Runs on Linux only. Fill `CLOUD_HOST_TOKEN` and `CLOUD_HOST_BROWSER_HOST` in `.env` as in the example. For a separate host, also fill `CLOUD_HOST_LISTEN_HOST` and `CLOUD_HOST_CONTROL_PLANE_URL`.

```sh
# Build the cloud-home base image. The supervisor uses the local tag and does not read a registry address.
docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
# Start the supervisor. It does not provision accounts automatically.
pnpm dev:cloud-host
```

Provision accounts on the Cloud page in the governance console.

## Official desktop

1. Open <https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml>, download the installer named in `path`, and install it.
2. Use `%LOCALAPPDATA%\Programs\DeepSeek Harness` or `C:\Program Files\DeepSeek Harness` as the install directory. For any other directory, fill in `config.json` yourself.

## Sign in

Use the administrator username and password from `.env`. The `admin` value below matches the example; replace it if you changed it.

```sh
# The first run writes ~/.dsh-enterprise/config.json and exits.
pnpm --filter @dsh-enterprise/client-shell dev login -u admin
```

Check `~/.dsh-enterprise/config.json`: `serverUrl` is `http://127.0.0.1:3000`, and `desktopExePath` and `desktopRuntimeJson` point at the install directory. If the last two are empty, delete that file, finish installing the desktop, and run login again. Sign in again and enter the password until it prints 「登录成功」.

Set `DSH_ENT_DIR` to use a different local data directory.

## Artifacts

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

On the Desktop packages page in the governance console, include the latest official version and publish it as the current rollout. Packing is rejected when `ENTERPRISE_SERVER_URL` is missing.

```sh
# Dependencies used to compile the artifact sidebar UI live in .kb-build-deps/ and are not committed.
# Pin @flowershow/remark-wiki-link at 3.4.0: later versions have no dist, and the knowledge-base UI build fails.
npm install --prefix .kb-build-deps esbuild@0.25.4 react-markdown@10.1.0 remark-gfm@4.0.1 @flowershow/remark-wiki-link@3.4.0
# Replace <当前下发版本> with the current rollout version from Desktop packages in the governance console.
pnpm plugins:pack -- --desktop-version <当前下发版本>
```

Upload the tar printed in the terminal to the Artifacts page in the governance console. In production you can click Generate artifact in the console.

## Local desktop

```sh
# Download the artifact to the enterprise desktop. Fails if the server has no artifact yet.
pnpm --filter @dsh-enterprise/client-shell dev sync
# Open the official desktop with the enterprise home.
pnpm --filter @dsh-enterprise/client-shell dev start
```

```sh
# Copy a personal preset from a published preset. Replace <presetId> with the preset id in the governance console.
pnpm --filter @dsh-enterprise/client-shell dev copy <presetId>
```

## Change plugins

```sh
# Build and write into the local enterprise desktop. Fails if those plugin directories are not in the home yet; run sync above first.
pnpm plugins:dev-home
# Fully quit the running desktop first. Do not run sync next; sync overwrites the files just written.
pnpm --filter @dsh-enterprise/client-shell dev start
```

To ship to everyone, run `plugins:pack` again and upload.

```sh
# Compile the UI only; do not write to the desktop.
pnpm plugins:build
```

After the governance console registers the artifact, employees sync to receive the new content.

## Change presets

Author them in a local DSH preset. The package root needs `package.json` (including `dsh.bundle`), `cordis.patch.yml`, and `skills/`.

- Submit with the publish-preset flow in the enterprise desktop.
- Or call `POST /api/presets/:presetId/versions` with a machine token. Drafts are rolled out only after they are published in the governance console.

## Checks

```sh
pnpm check
pnpm lint
pnpm test
pnpm build
```

The acceptance commands below connect to a real database. Do not run `verify:artifact-sync` and `verify:governance` at the same time. `verify:kb` needs a local vault named `obsidian-kb`, or `KB_VERIFY_SOURCE_DIR` pointing at a notes vault that contains markdown.

```sh
# Sign-in, machine registration, preset reporting, entitlement list, session revoke
pnpm verify:control-plane
# Artifact build, registration, sync materialization, tamper rejection, version guard
pnpm verify:artifact-sync
# Publish and disable, accounts, personal copies, console hosting
pnpm verify:governance
# Preset submit channel
pnpm verify:preset-submit
# Plugin market
pnpm verify:extension-market
# Desktop packages
pnpm verify:desktop-packages
# Knowledge base
pnpm verify:kb
# Artifact visibility
pnpm verify:artifact-visibility
```

Run the following when the official desktop is installed locally. They skip if it is not installed.

```sh
# Desktop client config contract diagnosis
pnpm contract:dump-config
# Whether local app-update.yml points at the enterprise update source
pnpm contract:desktop-update
```

## Build images

Do this on Linux with the source tree. First generate the host program on Windows, then place `host.exe` and `.src-stamp` in the source tree. The build stops if either file is missing or does not match the source.

```powershell
powershell -File packages/client-shell/host/build.ps1
```

```sh
# Build the backend and supervisor from source.
docker compose build server cloud-host
# The cloud-home base image is not a compose service; build it separately.
docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
```

To push images to your own registry, tag the images above with the registry address, then run `docker compose push`. Changing an approved desktop version does not require rebuilding the cloud-home base image.
