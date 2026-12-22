/**
 * @file 专家列表卡
 * @desc 原型 presets.html 的列表：状态胶囊、搜索、行选择与批量条。批量发布/下线没有端点，
 *   按钮禁用并只标一次「接口待补齐」（§7.5 / §10.3）。草稿才显示「发布」，已发布才显示「禁用」，
 *   已禁用只显示「启用」（状态不满足则隐藏，§9.3）
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { BotIcon } from 'lucide-react';

import { BulkBar } from '@/components/common/BulkBar';
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { DataTable, selectionColumn } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CAPABILITIES } from '@/config/capabilities';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import {
  presetDisplayName,
  presetGrantEditable,
  type PresetBucket,
  type PresetRow,
} from '@/lib/catalog-view';
import { formatActivityTime } from '@/lib/format';
import { PRESET_STATUS } from '@/lib/status';

const BUCKETS: { value: PresetBucket | typeof ALL_OPTION; label: string }[] = [
  { value: ALL_OPTION, label: '全部' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '仅草稿' },
  { value: 'disabled', label: '已禁用' },
];

export interface PresetListCardProps {
  rows: PresetRow[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onView: (row: PresetRow) => void;
  onGrant: (row: PresetRow) => void;
  onPublish: (row: PresetRow) => void;
  onDisable: (row: PresetRow) => void;
  onEnable: (row: PresetRow) => void;
  onDelete: (row: PresetRow) => void;
}

function useColumns(
  onView: PresetListCardProps['onView'],
  onGrant: PresetListCardProps['onGrant'],
  onPublish: PresetListCardProps['onPublish'],
  onDisable: PresetListCardProps['onDisable'],
  onEnable: PresetListCardProps['onEnable'],
  onDelete: PresetListCardProps['onDelete'],
) {
  return useMemo<ColumnDef<PresetRow>[]>(
    () => [
      selectionColumn((row) => presetDisplayName(row)),
      {
        id: 'name',
        header: '专家',
        meta: { fill: true, wrap: true },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{presetDisplayName(row.original)}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              {row.original.preset.presetId}
            </span>
          </span>
        ),
      },
      {
        id: 'version',
        header: '版本',
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-2">
            {row.original.current ? (
              <span className="font-mono text-xs">{row.original.current.version}</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
            {row.original.draft ? (
              <Badge variant="warn">草稿 {row.original.draft.version}</Badge>
            ) : null}
          </span>
        ),
      },
      {
        id: 'bucket',
        header: '状态',
        accessorFn: (row) => row.bucket,
        filterFn: 'equals',
        cell: ({ row }) => {
          const word = PRESET_STATUS[row.original.bucket] ?? PRESET_STATUS.draft!;
          return <Badge variant={word.tone}>{word.label}</Badge>;
        },
      },
      {
        id: 'updatedAt',
        header: '更新时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatActivityTime(row.original.updatedAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => {
          const canDelete =
            row.original.preset.status === 'draft' || row.original.preset.status === 'disabled';
          return (
            <>
              {row.original.bucket !== 'disabled' && row.original.draft ? (
                <Button size="xs" onClick={() => onPublish(row.original)}>
                  发布
                </Button>
              ) : null}
              {presetGrantEditable(row.original.bucket, row.original.preset.presetId) ? (
                <Button size="xs" onClick={() => onGrant(row.original)}>
                  授权
                </Button>
              ) : null}
              {row.original.bucket === 'published' ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  onClick={() => onDisable(row.original)}
                >
                  禁用
                </Button>
              ) : null}
              {row.original.bucket === 'disabled' ? (
                <Button size="xs" onClick={() => onEnable(row.original)}>
                  启用
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  onClick={() => onDelete(row.original)}
                >
                  删除
                </Button>
              ) : null}
              <Button size="xs" variant="ghost" onClick={() => onView(row.original)}>
                详情
              </Button>
            </>
          );
        },
      },
    ],
    [onDelete, onDisable, onEnable, onGrant, onPublish, onView],
  );
}

export function PresetListCard({
  rows,
  status,
  refreshing,
  onRetry,
  onView,
  onGrant,
  onPublish,
  onDisable,
  onEnable,
  onDelete,
}: PresetListCardProps) {
  const [bucket, setBucket] = useState(ALL_OPTION);
  const [query, setQuery] = useState('');
  const columns = useColumns(onView, onGrant, onPublish, onDisable, onEnable, onDelete);
  const { table, pager, filtered, rowCount, selectedRows } = useTableQuery({
    data: rows,
    columns,
    getRowId: (row) => row.preset.presetId,
    paging: { kind: 'all' },
    canSelect: () => true,
    filters: { bucket: bucket === ALL_OPTION ? undefined : bucket },
    search: {
      query,
      text: (row) =>
        `${presetDisplayName(row)} ${row.preset.presetId} ${row.preset.profile?.description ?? ''} ${row.current?.version ?? ''} ${row.draft?.version ?? ''}`,
    },
  });

  const counts = useMemo(() => {
    const byBucket: Record<PresetBucket, number> = { published: 0, draft: 0, disabled: 0 };
    let drafts = 0;
    for (const row of rows) {
      byBucket[row.bucket] += 1;
      if (row.draft) drafts += 1;
    }
    return { byBucket, drafts };
  }, [rows]);

  const ready = status === 'ready';

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>专家列表</h2>
        </CardTitle>
        <CardDescription>
          按最近版本时间倒序。草稿必须逐条发布；发布中的版本才能被终端拉取。
        </CardDescription>
        {ready ? (
          <CardAction>
            <Badge>共 {rows.length} 个</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索名称或标识' }}
        chips={
          <ToolbarChips
            label="按状态筛选"
            value={bucket}
            onChange={setBucket}
            options={BUCKETS.map((item) => ({
              ...item,
              count: item.value === ALL_OPTION ? rows.length : counts.byBucket[item.value],
            }))}
          />
        }
        count={ready ? rowCount : undefined}
        countNote={bucket !== ALL_OPTION || query.trim() ? '前端过滤' : undefined}
        onRefresh={onRetry}
        refreshing={refreshing}
      />
      <BulkBar count={selectedRows.length}>
        <Button size="xs" disabled>
          批量发布
        </Button>
        <Button size="xs" variant="ghost" disabled>
          批量下线
        </Button>
        {CAPABILITIES.bulkActions ? null : (
          <CapabilityGap reason="需要批量接口：当前没有专家的批量发布或批量下线端点。" />
        )}
      </BulkBar>
      <DataTable
        table={table}
        caption="专家：名称、版本、状态与更新时间"
        status={status}
        refreshing={refreshing}
        onRetry={onRetry}
        filtered={filtered}
        empty={{
          icon: BotIcon,
          title: '还没有专家',
          desc: '提交通道登记专家后，草稿版本会显示在这里。',
          filteredTitle: '没有匹配的专家',
          filteredDesc: '清空搜索或切换状态筛选。',
        }}
        rowState={(row) => (row.bucket === 'disabled' ? { tone: 'muted' } : undefined)}
        pager={pager}
        summary={
          ready && rows.length > 0
            ? `${counts.byBucket.published} 个已发布、${counts.byBucket.draft} 个仅草稿、${counts.byBucket.disabled} 个已禁用；${counts.drafts} 个草稿版本待发布`
            : undefined
        }
        note="按最近版本时间倒序"
      />
    </Card>
  );
}
