/**
 * @file 插件与技能列表卡
 * @desc 类型分段、状态胶囊、行选择与批量条。名称可打开详情；列表接口不含解包结果，
 *   兼容范围列显示「—」，审核详情里再给出声明范围。批量上架/下架无端点，禁用并只标一次缺口。
 *   最新版本为草稿或已下架时显示「上架」，已上架时显示「下架」；所有版本未上架时允许删除
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { BlocksIcon } from 'lucide-react';

import { BulkBar } from '@/components/common/BulkBar';
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { DataTable, selectionColumn } from '@/components/common/DataTable';
import { ALL_OPTION, DataToolbar, ToolbarChips } from '@/components/common/DataToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CAPABILITIES } from '@/config/capabilities';
import type { Extension, ExtensionVersionStatus } from '@/contracts/catalog';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { extensionDisplayName, extensionHead, extensionSource } from '@/lib/catalog-view';
import { formatActivityTime } from '@/lib/format';
import { EXTENSION_VERSION_STATUS } from '@/lib/status';

const STATUSES: { value: ExtensionVersionStatus | typeof ALL_OPTION; label: string }[] = [
  { value: ALL_OPTION, label: '全部' },
  { value: 'published', label: '已上架' },
  { value: 'draft', label: '草稿' },
  { value: 'unpublished', label: '已下架' },
];

export interface ExtensionListCardProps {
  extensions: Extension[];
  status: RemoteStatus;
  refreshing: boolean;
  onRetry: () => void;
  onReview: (extension: Extension) => void;
  onPublish: (extension: Extension) => void;
  onUnpublish: (extension: Extension) => void;
  onDelete: (extension: Extension) => void;
}

function useColumns(
  onReview: ExtensionListCardProps['onReview'],
  onPublish: ExtensionListCardProps['onPublish'],
  onUnpublish: ExtensionListCardProps['onUnpublish'],
  onDelete: ExtensionListCardProps['onDelete'],
) {
  return useMemo<ColumnDef<Extension>[]>(
    () => [
      selectionColumn((row) => extensionDisplayName(row)),
      {
        id: 'name',
        header: '名称',
        cell: ({ row }) => {
          const displayName = extensionDisplayName(row.original);
          const hasDistinctIdentifier = displayName !== row.original.name;
          return (
            <span className="flex min-w-0 flex-col items-start">
              <Button
                variant="link"
                size="xs"
                aria-label={`查看${displayName}详情`}
                aria-haspopup="dialog"
                title="打开插件与技能详情"
                className="h-auto px-0 font-medium"
                onClick={() => onReview(row.original)}
              >
                {displayName}
              </Button>
              {hasDistinctIdentifier ? (
                <Button
                  variant="link"
                  size="xs"
                  aria-label={`查看${displayName}详情`}
                  aria-haspopup="dialog"
                  title="打开插件与技能详情"
                  className="h-auto px-0 font-mono text-xs text-muted-foreground"
                  onClick={() => onReview(row.original)}
                >
                  {row.original.name}
                </Button>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'type',
        header: '类型',
        accessorFn: (row) => row.type,
        filterFn: 'equals',
        cell: ({ row }) => <Badge>{row.original.type === 'plugin' ? '插件' : '技能'}</Badge>,
      },
      {
        id: 'version',
        header: '版本',
        cell: ({ row }) => {
          const head = extensionHead(row.original);
          return head ? (
            <span className="font-mono text-xs">{head.version}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: 'source',
        header: '来源',
        cell: ({ row }) => extensionSource(extensionHead(row.original)),
      },
      {
        id: 'license',
        header: '许可证',
        cell: ({ row }) => {
          const license = extensionHead(row.original)?.license;
          return license ? (
            <span className="font-mono text-xs">{license}</span>
          ) : (
            <Badge variant="warn">缺失</Badge>
          );
        },
      },
      {
        id: 'compat',
        header: '兼容范围',
        cell: () => <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'versionStatus',
        header: '状态',
        accessorFn: (row) => extensionHead(row)?.status ?? '',
        filterFn: 'equals',
        cell: ({ row }) => {
          const head = extensionHead(row.original);
          if (!head) return <span className="text-muted-foreground">—</span>;
          const word = EXTENSION_VERSION_STATUS[head.status];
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
          const head = extensionHead(row.original);
          const canDelete =
            row.original.versions.length > 0 &&
            row.original.versions.every((version) => version.status !== 'published');
          return (
            <div className="flex items-center justify-end gap-1">
              {head && head.status !== 'published' ? (
                <Button
                  size="xs"
                  variant="outline"
                  className="min-w-12 justify-center"
                  onClick={() => onPublish(row.original)}
                >
                  上架
                </Button>
              ) : null}
              {head?.status === 'published' ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  className="min-w-12 justify-center"
                  onClick={() => onUnpublish(row.original)}
                >
                  下架
                </Button>
              ) : null}
              <Button
                size="xs"
                variant="outline"
                className="min-w-12 justify-center"
                onClick={() => onReview(row.original)}
              >
                {head?.status === 'published' ? '查看' : '审核'}
              </Button>
              {canDelete ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  className="min-w-12 justify-center"
                  onClick={() => onDelete(row.original)}
                >
                  删除
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [onDelete, onPublish, onReview, onUnpublish],
  );
}

export function ExtensionListCard({
  extensions,
  status,
  refreshing,
  onRetry,
  onReview,
  onPublish,
  onUnpublish,
  onDelete,
}: ExtensionListCardProps) {
  const [type, setType] = useState(ALL_OPTION);
  const [versionStatus, setVersionStatus] = useState(ALL_OPTION);
  const [query, setQuery] = useState('');
  const columns = useColumns(onReview, onPublish, onUnpublish, onDelete);
  const data = useMemo(
    () => [...extensions].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [extensions],
  );
  const { table, pager, filtered, rowCount, selectedRows } = useTableQuery({
    data,
    columns,
    getRowId: (row) => row.id,
    paging: { kind: 'all' },
    canSelect: () => true,
    filters: {
      type: type === ALL_OPTION ? undefined : type,
      versionStatus: versionStatus === ALL_OPTION ? undefined : versionStatus,
    },
    search: {
      query,
      text: (row) => {
        const head = extensionHead(row);
        return `${extensionDisplayName(row)} ${row.name} ${head?.version ?? ''} ${head?.license ?? ''}`;
      },
    },
  });

  const counts = useMemo(() => {
    const byType = { plugin: 0, skill: 0 };
    const byStatus: Record<ExtensionVersionStatus, number> = {
      draft: 0,
      published: 0,
      unpublished: 0,
    };
    for (const extension of data) {
      byType[extension.type] += 1;
      const head = extensionHead(extension);
      if (head) byStatus[head.status] += 1;
    }
    return { byType, byStatus };
  }, [data]);

  const ready = status === 'ready';

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>插件与技能</h2>
        </CardTitle>
        <CardDescription>
          插件上架前会做红线扫描和兼容判定；所有已上架版本下架后可永久删除条目及版本记录。
        </CardDescription>
        {ready ? (
          <CardAction>
            <Badge>共 {data.length} 个</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <DataToolbar
        search={{ value: query, onChange: setQuery, placeholder: '搜索名称或标识' }}
        seg={
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-label="按类型筛选"
            value={type}
            onValueChange={(next) => {
              if (next) setType(next);
            }}
          >
            <ToggleGroupItem value={ALL_OPTION}>{`全部 ${data.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="plugin">{`插件 ${counts.byType.plugin}`}</ToggleGroupItem>
            <ToggleGroupItem value="skill">{`技能 ${counts.byType.skill}`}</ToggleGroupItem>
          </ToggleGroup>
        }
        chips={
          <ToolbarChips
            label="按状态筛选"
            value={versionStatus}
            onChange={setVersionStatus}
            options={STATUSES.map((item) => ({
              ...item,
              count: item.value === ALL_OPTION ? undefined : counts.byStatus[item.value],
            }))}
          />
        }
        count={ready ? rowCount : undefined}
        countNote={
          type !== ALL_OPTION || versionStatus !== ALL_OPTION || query.trim()
            ? '前端过滤'
            : undefined
        }
        onRefresh={onRetry}
        refreshing={refreshing}
      />
      <BulkBar count={selectedRows.length}>
        <Button size="xs" disabled>
          批量上架
        </Button>
        <Button size="xs" variant="ghost" disabled>
          批量下架
        </Button>
        {CAPABILITIES.bulkActions ? null : (
          <CapabilityGap reason="需要批量接口：当前没有插件与技能的批量上架或批量下架端点。" />
        )}
      </BulkBar>
      <DataTable
        table={table}
        caption="插件与技能：名称、类型、最新版本、来源、许可证、状态与更新时间"
        status={status}
        refreshing={refreshing}
        onRetry={onRetry}
        filtered={filtered}
        empty={{
          icon: BlocksIcon,
          title: '还没有插件与技能',
          desc: '提交通道登记插件或技能后，会显示在这里。',
          filteredTitle: '没有匹配的扩展',
          filteredDesc: '调整类型、状态或搜索关键词。',
        }}
        rowState={(row) =>
          extensionHead(row)?.status === 'unpublished' ? { tone: 'muted' } : undefined
        }
        pager={pager}
        hint="兼容范围和网络白名单在审核详情中查看。列表不逐个解包，因此这两项不在表内展开。"
        summary={
          ready && data.length > 0
            ? `${data.length} 个扩展：${counts.byStatus.published} 个已上架、${counts.byStatus.draft} 个草稿、${counts.byStatus.unpublished} 个已下架`
            : undefined
        }
        note="按更新时间倒序"
      />
    </Card>
  );
}
