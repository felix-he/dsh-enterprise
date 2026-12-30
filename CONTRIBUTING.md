# Contributing

English | [简体中文](CONTRIBUTING.zh-CN.md)

Read the [README](README.md) for product boundaries, then [Development](DEVELOPMENT.md) to bring the environment up.

## Development conventions

1. Find the cause from requirements, module boundaries, and the call chain, and fix the root. Do not patch, hard-code, or bypass the problem logic.
2. Open a branch for feature work. Do not develop directly on the default branch.
3. Use `type(scope): subject` for commit messages.
4. Settle the architecture first and get a working path. Interfaces may reserve extension points; do not implement imagined requirements in advance.
5. Edit patches and YAML with Node, and keep LF.
6. Credentials must not appear in patches, command lines, session events, standard output, or audit details.
7. Install third-party plugins with official `dsh plugin` or the desktop package manager. Do not write profiles with standalone pnpm or npm.

Source comments keep the existing file header: `@file`, `@desc`, `@author`.

## Before commit

From the repository root:

```sh
pnpm check
pnpm lint
pnpm test
```

If you changed the governance console UI, also run `pnpm lint:console`. Run `pnpm verify:*` commands that need a real database only when PostgreSQL is available locally.

## Documentation

Public documentation records current conclusions, constraints, and usage only. Do not put customer proposals, quotes, internal schedules, or local machine paths into the repository.

The repository release version lives in the root `package.json`. Record changes in [CHANGELOG.md](CHANGELOG.md). Tag releases with a leading `v`, for example `v0.1.0`.
