/**
 * @file 插件与技能治理操作确认
 * @desc 发布执行红线与兼容判定，下架与永久删除展示各自影响。成功后由调用方 refetch
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import {
  deleteExtension,
  publishExtension,
  unpublishExtension,
  type Extension,
} from '@/contracts/catalog';
import { extensionDisplayName, extensionHead } from '@/lib/catalog-view';

export type ExtensionAction = {
  kind: 'publish' | 'unpublish' | 'delete';
  extension: Extension;
  version?: string;
};

function describe(action: ExtensionAction): DangerRequest | null {
  const head = extensionHead(action.extension);
  if (!head) return null;
  const name = extensionDisplayName(action.extension);
  const { id } = action.extension;
  const version = action.version ?? head.version;
  if (action.kind === 'publish') {
    return {
      title: `上架${name} ${head.version}`,
      confirmLabel: '上架',
      successMessage: `已上架${name} ${head.version}`,
      impacts: [
        '该版本上架后出现在终端目录，可以下载。',
        '插件会先做红线扫描和桌面版本兼容判定，未通过则保持原状态。',
        '技能不做机器检查，上架只改变版本状态。',
      ],
      run: async () => {
        await publishExtension(id, head.version);
      },
    };
  }
  if (action.kind === 'unpublish') {
    return {
      title: `下架${name} ${version}`,
      confirmLabel: '下架',
      tone: 'destructive',
      successMessage: `已下架${name} ${version}`,
      impacts: [
        '该版本从终端目录撤下，新会话无法下载。',
        '已经安装的副本不会被删除。',
        '同一版本可以再次上架。',
      ],
      run: async () => {
        await unpublishExtension(id, version);
      },
    };
  }

  return {
    title: `永久删除${name}及其 ${action.extension.versions.length} 个版本`,
    confirmLabel: '永久删除',
    tone: 'destructive',
    successMessage: `已永久删除${name}`,
    warningMessage: (result) => {
      const response = result as { warning?: string };
      return response.warning ?? null;
    },
    impacts: [
      '治理记录、版本历史、提交人归因和存储包将永久删除，无法恢复。',
      '条目必须没有已上架版本，已发布版本需先逐个下架。',
      '桌面端及其他客户端中已有的安装副本不会被卸载。',
    ],
    run: () => deleteExtension(id),
  };
}

export function ExtensionConfirm({
  action,
  onClose,
  onDone,
}: {
  action: ExtensionAction | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo(() => (action ? describe(action) : null), [action]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
