/**
 * @file 知识库待装载卡
 * @desc 原型 index.html「知识库与凭据」按裁决只保留装载状态：列出 indexedAt 为空（已注册未装载）的知识库，
 *   客户端检索不到其中任何文档；装载动作在知识库页
 * @author TraeCode
 */
import { DatabaseIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { EmptyState } from '@/components/common/EmptyState';
import { ListItem } from '@/components/common/ListItem';
import { StatePanel } from '@/components/common/StatePanel';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { KbVault } from '@/contracts/kb';
import { formatRecordTime } from '@/lib/format';

export function KbLoadCard({ vaults, onRetry }: { vaults: KbVault[] | null; onRetry: () => void }) {
  const unloaded = vaults?.filter((v) => v.indexedAt === null) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>知识库</h2>
        </CardTitle>
        <CardDescription>装载状态</CardDescription>
      </CardHeader>
      {vaults === null ? (
        <StatePanel
          tone="danger"
          title="加载失败"
          desc="知识库列表没有返回，请重试；持续出现请提供请求时间。"
          actions={
            <Button variant="outline" size="sm" onClick={onRetry}>
              重试
            </Button>
          }
        />
      ) : unloaded.length === 0 ? (
        <EmptyState
          icon={DatabaseIcon}
          title="全部知识库已装载"
          desc={
            vaults.length > 0
              ? '新注册的知识库装载前会出现在这里。'
              : '尚未注册知识库，可在知识库页注册。'
          }
        />
      ) : (
        <ul>
          {unloaded.map((vault) => (
            <ListItem
              key={vault.vaultId}
              tone="warn"
              title={`${vault.vaultId} 已注册未装载`}
              desc="索引时间为空，客户端检索不到任何文档"
              meta={`创建于 ${formatRecordTime(vault.createdAt)}`}
              action={
                <Button size="sm" variant="outline" asChild>
                  <Link to="/kb">去装载</Link>
                </Button>
              }
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
