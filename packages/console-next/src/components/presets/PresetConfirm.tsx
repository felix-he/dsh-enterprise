/**
 * @file 专家写操作确认
 * @desc 发布、禁用、启用和删除都走 DangerConfirm。发布只针对创建时间最新的草稿；
 *   成功后由调用方 refetch，不在本地改状态
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { deletePreset, disablePreset, enablePreset, publishPreset } from '@/contracts/catalog';
import type { PresetRow } from '@/lib/catalog-view';

export type PresetAction =
  | { kind: 'publish'; row: PresetRow }
  | { kind: 'disable'; row: PresetRow }
  | { kind: 'enable'; row: PresetRow }
  | { kind: 'delete'; row: PresetRow };

function describe(action: PresetAction): DangerRequest {
  const name = action.row.preset.displayName;
  const id = action.row.preset.presetId;
  if (action.kind === 'publish') {
    const version = action.row.draft?.version ?? '';
    return {
      title: `发布${name} ${version}`,
      confirmLabel: `发布 ${version}`,
      successMessage: `已发布${name} ${version}`,
      impacts: [
        '该草稿变为已发布，终端下次同步可以拉取。',
        '专家状态联动为已发布。',
        '其他已发布版本仍保留，不会被自动下线。',
      ],
      run: async () => {
        await publishPreset(id, version);
      },
    };
  }
  if (action.kind === 'disable') {
    return {
      title: `禁用${name}`,
      confirmLabel: '禁用',
      tone: 'destructive',
      successMessage: `已禁用${name}`,
      impacts: [
        '专家从权益清单中立即剔除，新会话不再看到它。',
        '已经拉到终端的副本不会被删除。',
        '重新启用只恢复已发布版本，不会自动发布草稿。',
      ],
      run: async () => {
        await disablePreset(id);
      },
    };
  }
  if (action.kind === 'enable') {
    return {
      title: `启用${name}`,
      confirmLabel: '启用',
      successMessage: `已启用${name}`,
      impacts: [
        '已发布版本重新进入终端目录。',
        '草稿不会因此变为已发布。',
        '从未发布过的专家不能直接启用，须先发布一个版本。',
      ],
      run: async () => {
        await enablePreset(id);
      },
    };
  }

  return {
    title: `永久删除${name}`,
    confirmLabel: '永久删除',
    tone: 'destructive',
    successMessage: `已永久删除${name}`,
    warningMessage: (result) => (result as { warning?: string }).warning ?? null,
    impacts: [
      '专家条目、全部版本历史和服务器存储包将永久删除，无法恢复。',
      '草稿和已禁用专家允许删除，已发布专家需先禁用。',
      '已下发到终端的内容不受该操作影响。',
    ],
    run: () => deletePreset(id),
  };
}

export function PresetConfirm({
  action,
  onClose,
  onDone,
}: {
  action: PresetAction | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo(() => (action ? describe(action) : null), [action]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
