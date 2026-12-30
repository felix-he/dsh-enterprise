# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

This file records repository release versions. Artifact, desktop package, plugin, and official DSH desktop versions are managed separately in the governance console and are not tied to the version numbers here.

## 0.1.1

- Cloud-home startup install may rewrite the lockfile to match the current plugin list, so a mismatch between the list and the lockfile does not keep recreating the container.
- Startup waits until official web is ready. After a confirmed start failure, automatic rebuild stops. If inspect or log evidence is insufficient, the process stays alive.

## 0.1.0

First public release.

- Provides the enterprise governance console, control-plane API, enterprise launcher, and cloud-home supervisor.
- Supports signed artifact rollout, preset and plugin governance, accounts, knowledge-base grants, model configuration, and desktop package management.
- Runs from source by default. Public container images and installers are not published yet.
- Licensed under Apache-2.0.
