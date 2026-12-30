# CONTEXT · DSH Enterprise Console

English | [简体中文](CONTEXT.zh-CN.md)

> Glossary. It defines terms only. It does not record implementation or serve as a specification.

## Governance domain

- **Console**: the only web UI of the enterprise governance console, and the place where all governance operations happen.
- **Preset**: a professional capability pack that can be assembled into an instance, registered by version. Governance actions = publish / enable / disable.
- **Artifact**: a distributable product of one assembly, containing the enterprise plugin list, trim list, `desktopVersion` version anchor, and file tree. Governance actions = register / withdraw.
- **Feed drift**: the locally registered artifact version does not match the current upstream feed version. It is a warning, not an error.
- **Extension**: an installable extension and its version chain, recorded in version order. Governance actions = publish / unpublish / republish. Version state transitions are bound by machine rules and cannot be overridden by hand.
- **Desktop Package**: the enterprise desktop client installer artifact, with source, sha512, and revision.
  - **current**: the version a newly installed instance should install.
  - **Include for download**: add a version to distribution.
  - **behind**: the currently released version is behind the latest version. Publish is blocked by behind and requires explicit acknowledgement.
- **Account**: an identity that can sign in to the console. Governance actions = create / enable / disable / reset password. Disable and password reset both invalidate existing sessions immediately.
- **KB**: knowledge assets kept on the server.
  - **Vault**: one knowledge-base load unit. Actions = upload and load / grant / refresh / deregister.
  - **KCT**: a short-lived access credential with an expiry, used by the instance to access a Vault.
  - **Access audit**: who accessed which Vault, when, and with which credential.
- **Telemetry**: product usage events reported by the instance (OTLP ingest). Best-effort reporting, with no delivery guarantee.

## General distinction

- **Governance vs capability**: governance = control-plane facts across instances, kept on the server and not implemented as plugins; capability = injection inside a single instance (plugin / config).
