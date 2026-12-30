# Production deployment

English | [简体中文](../zh-CN/deploy.md)

Put `docker-compose.yml` and `deploy/` on Linux. Run the commands below in the directory that contains `docker-compose.yml`. The default is to build from source. PostgreSQL uses the container in the compose file.

If you have already pushed images to your own registry, set `DSH_SERVER_IMAGE`, `DSH_CLOUD_HOST_IMAGE`, and `DSH_POSTGRES_IMAGE`, then pull.

## First time

1. Run `pnpm keys:generate` on a development machine. Do not reuse development keys in production. Generate a separate pair, copy these two files to the production host, and `chmod 600` the private key:

   ```text
   /etc/dsh-enterprise/keys/signing.pem
   /etc/dsh-enterprise/keys/signing.pub.pem
   ```

2. Prepare directories and passwords. If `/etc/dsh-enterprise/env` already exists, do not overwrite it; edit it according to the comments in the file before starting. Sample addresses and passwords must be changed.

   ```sh
   mkdir -p /etc/dsh-enterprise/keys /var/lib/dsh-enterprise/data /var/lib/dsh-enterprise/postgres /var/lib/dsh-enterprise/cloud-host
   # The postgres user in the database container is 999.
   chown 999:999 /var/lib/dsh-enterprise/postgres
   install -m 600 deploy/env.example /etc/dsh-enterprise/env
   ```

3. Build images and start. The build machine needs the source tree. Generate the Windows host program on Windows first; see [Development](../DEVELOPMENT.md).

   ```sh
   docker compose build server cloud-host
   docker compose up -d
   docker build -t dsh-enterprise-cloud-home:node24 -f packages/cloud-host/Dockerfile packages/cloud-host
   ```

   If you have no source tree and only pull existing images:

   ```sh
   docker compose pull
   docker compose up -d
   ```

   In that case, also prepare the cloud-home base image under the local tag `dsh-enterprise-cloud-home:node24` used by the supervisor.

Provision accounts on the Cloud page in the governance console.

| Purpose      | Address                                                |
| ------------ | ------------------------------------------------------ |
| Console      | `http://<LAN IP>:3000/console/`                        |
| Health check | `http://<LAN IP>:3000/health`                          |
| Database     | `<LAN IP>:5433`, user `dsh`, database `dsh_enterprise` |
| Supervisor   | `<LAN IP>:3921`                                        |
| Cloud home   | `<LAN IP>:18080` and up                                |

The database port is published on all interfaces. The password is the only barrier. Do not expose this compose stack directly to the public internet.

## Update

When updating from source, run `docker compose build` again, then `up -d`. When only pulling images, do not add `--build`. Do not omit the service name, or the database image will be processed again.

```sh
# Update the backend only. The data directory is kept; migrations run at startup.
docker compose pull server
docker compose up -d server
```

To update only the supervisor, replace `server` with `cloud-host`. To update both, write `server cloud-host`.

When the cloud-home base image changes, rebuild or pull it and keep the local tag `dsh-enterprise-cloud-home:node24`. Changing an approved desktop version does not require replacing this image.

## Reinstall the cloud runtime

Use an approved desktop version from the governance console for `<版本>`. Install inside the cloud-home image; do not `npm install` on the host. Do not delete an old version directory that an account container still mounts.

```sh
mkdir -p /var/lib/dsh-enterprise/cloud-host/runtime/<版本>
docker run --rm \
  -v /var/lib/dsh-enterprise/cloud-host/runtime/<版本>:/opt/dsh-runtime \
  -w /opt/dsh-runtime \
  dsh-enterprise-cloud-home:node24 \
  sh -c "npm install @deepseek-ai/dsh@<版本>"
```

Install and sign in with the first enterprise installer produced on this machine on one Windows employee computer.
