# Security

English | [简体中文](zh-CN/SECURITY.md)

## Report a vulnerability

Do not put unfixed vulnerability details, real passwords, tokens, or knowledge-base text in a public issue.

Report through the repository private channel: open **Security → Report a vulnerability** on the GitHub repository. If that entry is not enabled yet, open an issue without exploit details and say that you need a private contact.

In the report, state the impact, reproduction conditions, and the fix direction you recommend. Do not attach production data.

## Defaults that must be changed before deployment

- Sample passwords in `.env` and `deploy/env.example`
- `CLOUD_HOST_TOKEN`
- Database password
- Artifact signing keys. `packages/client-shell/src/assets/public.pem` in this repository matches only the default development public key. Production must generate a separate pair and replace it.

## Exposure

- The governance console and API listen on localhost or the intranet by default. Do not put an unhardened instance on the public internet.
- Production compose publishes database port `5433` on all interfaces. The password is the only barrier.
- The cloud-home supervisor mounts the Docker socket, which is equivalent to high privilege on the host.
- Knowledge-base text, sessions, and model keys stay on the server or in the local home by current design. Do not commit `data/`, `.env`, or `keys/`.

## Support scope

Security fixes apply to the current code on the default branch. This project depends on the official DeepSeek Harness runtime. Handle upstream vulnerabilities through the official upstream channel.
