/**
 * @file 云 home web 默认工作区目录 patch
 * @desc 容器无 xdg-user-dir；为 workspace-controller 写入 documentsDirectory 覆盖官方默认解析。
 * @author felix-he
 */
import { parsePatchFile, renderPatchFile } from '../patch/patch-file.js';
import { removePatchEntryById } from '../patch/patch-entry.js';
import { yamlScalar } from '../patch/yaml-scalar.js';

export const WORKSPACE_CONTROLLER_ID = 'workspace-controller';
/** 云 home 容器内家目录挂载点；默认工作区落在其下 deepseek-harness/default-workspace */
export const CLOUD_HOME_DOCUMENTS_DIRECTORY = '/dsh-home';

const WORKSPACE_CONTROLLER_PACKAGE = '@deepseek-ai/dsh-api-workspace-controller';

export function renderCloudHomeWorkspaceControllerEntry(): string {
  return [
    `- id: ${WORKSPACE_CONTROLLER_ID}`,
    `  name: ${yamlScalar(WORKSPACE_CONTROLLER_PACKAGE)}`,
    '  config:',
    `    documentsDirectory: ${yamlScalar(CLOUD_HOME_DOCUMENTS_DIRECTORY)}`,
  ].join('\n');
}

/** 云 home 物化：确保用户区有且仅有一条 workspace-controller，并指定 documentsDirectory */
export function applyCloudHomeWorkspaceControllerPatch(patchRaw: string): string {
  const parsed = parsePatchFile(patchRaw);
  const entryLines = [
    ...removePatchEntryById(parsed.entryLines, WORKSPACE_CONTROLLER_ID),
    ...renderCloudHomeWorkspaceControllerEntry().split('\n'),
  ];
  return renderPatchFile({ ...parsed, entryLines });
}
