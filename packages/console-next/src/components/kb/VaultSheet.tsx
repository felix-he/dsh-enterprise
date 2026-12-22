/**
 * @file 知识库详情
 * @desc 只展示列表与授权人数里已有的字段。刷新索引与注销本期不渲染（§1.4）。
 *   没有体积、最近访问这些接口，不补原型示例
 * @author TraeCode
 */
import { Link } from 'react-router-dom';

import { KeyValueList } from '@/components/common/KeyValueList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { formatActivityTime, formatCount, formatRecordTime } from '@/lib/format';

import type { VaultRow } from './VaultListCard';

export function VaultSheet({ row, onClose }: { row: VaultRow | null; onClose: () => void }) {
  const shown = useRetainedValue(row);
  return (
    <Sheet open={row !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{shown?.displayName ?? ''}</SheetTitle>
          <SheetDescription>
            {shown ? `${shown.vaultId} · ${shown.loaded ? '已装载' : '未装载'}` : ''}
          </SheetDescription>
        </SheetHeader>
        {shown ? (
          <SheetBody className="gap-4">
            <KeyValueList
              items={[
                { label: '知识库标识', value: shown.vaultId, mono: true, copy: shown.vaultId },
                {
                  label: '状态',
                  value: shown.loaded ? (
                    <Badge variant="ok">已装载</Badge>
                  ) : (
                    <Badge variant="warn">未装载</Badge>
                  ),
                },
                { label: '文档', value: formatCount(shown.docCount) },
                { label: '资产', value: formatCount(shown.assetCount) },
                { label: '索引完成', value: formatActivityTime(shown.indexedAt), mono: true },
                {
                  label: '已授权',
                  value:
                    shown.grantCount === null ? null : `${formatCount(shown.grantCount)} 个账号`,
                },
                { label: '创建时间', value: formatRecordTime(shown.createdAt), mono: true },
              ]}
            />
            <Button variant="outline" size="sm" asChild>
              <Link to="/kb-audit">查看访问记录</Link>
            </Button>
          </SheetBody>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
