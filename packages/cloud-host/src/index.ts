/**
 * @file 云 home 监督包公共面
 * @desc 导出类型、客户端与监督域实现供控制面与单测复用。
 * @author felix-he
 */
export type {
  CloudHomeStatus,
  CloudHomeView,
  CloudHomeProvisionResult,
  ApprovedRuntimeView,
} from './homes/types.js';
export { ApprovedRuntimeStore } from './runtime/approved-runtime-store.js';
export type { CloudHomeStartFailure } from './homes/types.js';
export { RuntimeInstallService, type RuntimeInstallPort } from './runtime/runtime-install.js';
export { runtimeVersionHostDir } from './runtime/version-dir.js';
export {
  createDefaultDshVersionRunner,
  dshBinJsHostPath,
  type DshVersionRunner,
} from './runtime/dsh-version.js';
export { checkRuntimeBeforeStart, type RuntimeGateResult } from './runtime/launch-gate.js';
export { createCloudHostClient, type CloudHostClient } from './http/client.js';
export {
  buildContainerRunPlan,
  dockerRunArgs,
  buildWebEntryCommand,
  CLOUD_HOME_CONTAINER_PATH,
  CLOUD_HOME_ENT_DIR_CONTAINER_PATH,
  CLOUD_RUNTIME_CONTAINER_PATH,
} from './container/docker-spec.js';
export {
  createDockerCliEngine,
  createFakeContainerEngine,
  type ContainerEngine,
} from './container/engine.js';
export { CloudHomeSupervisor } from './homes/supervisor.js';
export {
  loadCloudHostConfig,
  cloudHostRuntimePresent,
  DEFAULT_CLOUD_HOME_DOCKER_IMAGE,
} from './config.js';
export {
  assertProvisionableUsername,
  isProvisionableUsername,
  cloudContainerName,
} from './homes/username-safety.js';
export { parseWebLaunchTokenFromLogText } from './login/parse-dsh-web-line.js';
export { buildCloudHomeEntryUrl } from './login/build-entry-url.js';
