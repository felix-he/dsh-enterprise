/**
 * @file 云 home 插件动作编排
 * @desc 控制面只校验已发布条目并调用监督进程。插件包经内部接口交给监督进程，不写云 home 目录。
 * @author felix-he
 */
import { CloudHostRequestError } from '@dsh-enterprise/cloud-host/client';
import type { CloudHomeView } from '@dsh-enterprise/cloud-host/types';
import { isProvisionableUsername } from '@dsh-enterprise/cloud-host';
import { isCatalogPluginEntryName } from '@dsh-enterprise/cloud-host/staged-tar';
import { getCloudHostClient } from './client.js';
import { findPublishedPluginByEntryName } from './plugin-action-prep.js';

export type PluginAdminOperation = 'install' | 'remove';

function rejectEntryName(entryName: string): boolean {
  return !isCatalogPluginEntryName(entryName.trim());
}

export async function orchestrateAdminPluginAction(
  username: string,
  operation: PluginAdminOperation,
  entryName: string,
): Promise<CloudHomeView> {
  const trimmed = entryName.trim();
  if (rejectEntryName(trimmed)) {
    throw new CloudHostRequestError(400, 'invalid_entry');
  }
  const home = await getCloudHostClient().get(username);
  if (!home) throw new CloudHostRequestError(404, 'not_provisioned');

  if (operation === 'install') {
    const published = await findPublishedPluginByEntryName(trimmed);
    if (!published) throw new CloudHostRequestError(409, 'not_published');
  }

  return getCloudHostClient().pluginAction(username, {
    mode: 'direct',
    operation,
    entryName: trimmed,
    packageName: trimmed,
  });
}

export async function orchestrateUserPluginAction(
  username: string,
  nonce: string,
): Promise<CloudHomeView> {
  if (!isProvisionableUsername(username)) {
    throw new CloudHostRequestError(400, 'invalid_username');
  }
  const home = await getCloudHostClient().get(username);
  if (!home) throw new CloudHostRequestError(404, 'not_provisioned');
  return getCloudHostClient().pluginAction(username, { nonce });
}
