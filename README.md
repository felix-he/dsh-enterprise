# DSH Enterprise

English | [简体中文](README.zh-CN.md)

Self-hosted enterprise control plane for DeepSeek Harness (DSH). On top of official DSH, it manages artifacts, presets, plugins and skills, accounts, knowledge-base grants, model configuration, desktop packages, and per-account cloud homes.

This repository does not fork DSH and does not include the official desktop installer. Employees keep using official DeepSeek Harness. The enterprise launcher signs in to the control plane, syncs signed releases, and starts the official desktop.

This is an independent project. It is not affiliated with DeepSeek and is not an official partnership.

## What it does

- **Governance console**: publish and withdraw artifacts; manage presets, the plugin market, accounts, knowledge bases, models, and desktop versions.
- **Enterprise launcher**: sign in to the control plane, download and verify signed artifacts, write the enterprise home, and open the official desktop.
- **Knowledge base**: published vaults are read-only, submissions go to an inbox, and access is granted per account. Knowledge-base text is not shipped inside artifacts.
- **Cloud home**: run `dsh --profile web` per account on Linux. After an employee computer is shut down, connected instant-messaging channels can still hold a session.

The desktop is the primary path in the office. The cloud home is a supplementary form and does not replace the official desktop.

![Enterprise launcher sign-in](assets/desktop-launcher.png)

![Enterprise workspace in the official desktop](assets/desktop-dsh.png)

![Governance console overview](assets/console-overview.png)

## Architecture

```text
Governance console / control plane
  ├─ Enterprise launcher → official desktop DSH
  └─ Supervisor → per-account cloud home (dsh web)
```

See [CONTEXT.md](CONTEXT.md) for terms.

## Requirements

- Node.js 24 or later, pnpm 11.7.0
- PostgreSQL 16
- Official DeepSeek Harness desktop (Windows)
- Cloud homes need Linux, Docker, and the cloud-home base image built from this repository

The default path today is to run from source. This repository does not publish public container images or installers yet. See [CHANGELOG.md](CHANGELOG.md) for repository release versions.

## Quick start

```sh
corepack enable pnpm
pnpm install
copy .env.example .env   # use cp on Unix
pnpm keys:generate
pnpm --filter @dsh-enterprise/server exec tsx scripts/apply-migrations.ts
pnpm --filter @dsh-enterprise/server db:seed
pnpm dev
```

Governance console: http://127.0.0.1:5173/console/  
API: http://127.0.0.1:3000

Then install the official desktop, sign in with the launcher, and sync. Full steps are in [DEVELOPMENT.md](DEVELOPMENT.md). Production deployment is in [deploy/README.md](deploy/README.md).

## Documentation

| Document                                  | Contents                                           |
| ----------------------------------------- | -------------------------------------------------- |
| [Development](DEVELOPMENT.md)             | Local startup, artifacts, acceptance commands      |
| [Production deployment](deploy/README.md) | Single-host Linux orchestration                    |
| [Changelog](CHANGELOG.md)                 | Repository release versions                        |
| [Contributing](CONTRIBUTING.md)           | Development conventions and pre-commit checks      |
| [Security](SECURITY.md)                   | Vulnerability reporting and deployment constraints |

## Security

Sample passwords, development signing keys, and the database port must not be used in production. Read [SECURITY.md](SECURITY.md) before deployment.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

This repository is licensed under [Apache License 2.0](LICENSE). Third-party components are listed in [NOTICE](NOTICE).
