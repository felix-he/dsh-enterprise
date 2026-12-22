/**
 * @file 云 home 已装插件
 * @desc 仅展示目录插件条目；安装与卸下由页级 DangerConfirm 确认。
 * @author TraeCode
 */
import { useMemo, useRef } from 'react';
import type { ColumnDef } from '@tanstack/react-table';

import { CloudHomePluginInstallBar } from '@/components/cloud-homes/CloudHomePluginInstallBar';
import { DataTable } from '@/components/common/DataTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { CloudHomeAction } from '@/components/cloud-homes/CloudHomeActions';
import type { Extension } from '@/contracts/catalog';
import { listCloudHomePlugins, type CloudHomeInstalledPlugin } from '@/contracts/cloud-homes';
import { useRemoteData } from '@/hooks/useRemoteData';
import { useTableQuery } from '@/hooks/useTableQuery';
import { filterInstalledCatalogPlugins } from '@/lib/cloud-homes-view';

export function CloudHomePluginsDialog({
  username,
  catalog,
  open,
  onClose,
  onRequestAction,
}: {
  username: string | null;
  /** 目录全部插件条目，用于收窄已装列表 */
  catalog: Extension[];
  open: boolean;
  onClose: () => void;
  onRequestAction: (action: CloudHomeAction) => void;
}) {
  const suggestOpenRef = useRef(false);

  const remote = useRemoteData(
    (signal) =>
      username && open
        ? listCloudHomePlugins(username, signal).then((r) => r.plugins)
        : Promise.resolve([] as CloudHomeInstalledPlugin[]),
    [username, open],
  );
  const raw = remote.data ?? [];
  const plugins = useMemo(() => filterInstalledCatalogPlugins(raw, catalog), [raw, catalog]);

  const installedNames = useMemo(() => new Set(plugins.map((p) => p.name)), [plugins]);

  const columns = useMemo<ColumnDef<CloudHomeInstalledPlugin>[]>(
    () => [
      {
        id: 'name',
        header: '包名',
        accessorFn: (row) => row.name,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.name}</span>,
      },
      {
        id: 'version',
        header: '版本',
        accessorFn: (row) => row.version ?? '',
        cell: ({ row }) =>
          row.original.version ? (
            <Badge className="font-mono">{row.original.version}</Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <Button
            variant="outline"
            size="xs"
            disabled={!username}
            onClick={() =>
              username &&
              onRequestAction({
                type: 'plugin-remove',
                username,
                entryName: row.original.name,
              })
            }
          >
            卸下
          </Button>
        ),
      },
    ],
    [username, onRequestAction],
  );

  const { table, pager } = useTableQuery({
    data: plugins,
    columns,
    getRowId: (row) => row.name,
    paging: { kind: 'all' },
  });

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent
        className="max-w-2xl"
        onEscapeKeyDown={(event) => {
          if (suggestOpenRef.current) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{username ? `${username} · 插件` : '插件'}</DialogTitle>
        </DialogHeader>
        <DialogBody className="gap-4">
          <div className="overflow-hidden rounded-md border">
            <DataTable
              table={table}
              caption="已装插件"
              status={remote.status}
              refreshing={remote.refreshing}
              onRetry={remote.reload}
              pager={pager}
              empty={{
                title: '未装市场插件',
                desc: '',
              }}
            />
          </div>
        </DialogBody>
        <CloudHomePluginInstallBar
          key={username ?? 'closed'}
          username={username}
          installedNames={installedNames}
          onRequestInstall={(entryName) =>
            username &&
            onRequestAction({
              type: 'plugin-install',
              username,
              entryName,
            })
          }
          onSuggestEscape={(open) => {
            suggestOpenRef.current = open;
          }}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
