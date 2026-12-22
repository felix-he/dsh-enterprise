/**
 * @file 知识库访问证据
 * @desc 原型 kb-audit.html tpl-audit / tpl-audit-denied：关键值（时间、账号、动作、知识库、路径、查询、返回字节、
 *   内容摘要、凭据、会话、结果）+ 授权依据。被拒绝的口径与 server 一致：知识库不在凭据签发时的授权快照内，
 *   拒绝在读取之前、不区分该库是否存在；解法是在知识库页调整授权后由终端重新取凭据。
 *   记录只追加，只读详情无常驻脚（§8.5），标识字段经 KeyValueList 复制
 * @author TraeCode
 */
import { InfoIcon, TriangleAlertIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { KeyValueList } from '@/components/common/KeyValueList';
import { Alert, AlertAction, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import type { KbAuditEvent } from '@/contracts/kb';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { formatBytes, formatCount, formatEventTime } from '@/lib/format';
import { KB_AUDIT_ACTION } from '@/lib/status';

function Evidence({ event, vaultName }: { event: KbAuditEvent; vaultName: string | null }) {
  const denied = event.action === 'denied';
  const action = KB_AUDIT_ACTION[event.action];

  return (
    <SheetBody>
      {denied ? (
        <Alert variant="danger">
          <TriangleAlertIcon />
          <AlertBody>
            <AlertTitle>请求被拒绝：知识库不在凭据的授权范围内</AlertTitle>
            <AlertDescription>
              凭据签发时的授权快照不含该知识库，拒绝发生在读取之前，未下发任何内容。如需放行，在知识库页把账号加入授权名单，终端重新取凭据后生效。
            </AlertDescription>
          </AlertBody>
          <AlertAction>
            <Button size="sm" variant="outline" asChild>
              <Link to="/kb">查看授权名单</Link>
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      <KeyValueList
        items={[
          { label: '时间', value: formatEventTime(event.occurredAt), mono: true },
          {
            label: '账号',
            value: event.username ?? '已删除账号',
            mono: event.username !== null,
          },
          { label: '账号 ID', value: event.accountId, mono: true, copy: event.accountId },
          { label: '动作', value: <Badge variant={action.tone}>{action.label}</Badge> },
          {
            label: '知识库',
            value:
              event.vaultId === null
                ? '可见知识库清单'
                : vaultName
                  ? `${vaultName} · ${event.vaultId}`
                  : event.vaultId,
            mono: event.vaultId !== null,
          },
          { label: denied ? '请求路径' : '路径', value: event.targetPath, mono: true },
          { label: '查询', value: event.query, mono: true },
          {
            label: '返回字节',
            value:
              event.targetBytes === null
                ? null
                : `${formatBytes(event.targetBytes)}（${formatCount(event.targetBytes)} B）`,
            mono: true,
          },
          {
            label: '内容摘要',
            value: event.targetSha256,
            mono: true,
            copy: event.targetSha256 ?? undefined,
          },
          { label: '凭据', value: event.kctId, mono: true, copy: event.kctId ?? undefined },
          { label: '会话', value: event.sessionId, mono: true },
          {
            label: '结果',
            value: denied ? (
              <Badge variant="danger">被拒绝</Badge>
            ) : (
              <Badge variant="ok">成功</Badge>
            ),
          },
          {
            label: '授权依据',
            value: denied
              ? '凭据授权快照不含该知识库'
              : event.vaultId === null
                ? '按凭据授权快照列出可见知识库'
                : '凭据授权快照包含该知识库',
          },
        ]}
      />
      <Alert>
        <InfoIcon />
        <AlertBody>
          <AlertTitle>记录不可修改</AlertTitle>
          <AlertDescription>访问记录只追加，不提供编辑或删除入口。</AlertDescription>
        </AlertBody>
      </Alert>
    </SheetBody>
  );
}

export function KbAuditSheet({
  event,
  vaultNames,
  onClose,
}: {
  event: KbAuditEvent | null;
  /** vaultId → 显示名 */
  vaultNames: ReadonlyMap<string, string>;
  onClose: () => void;
}) {
  const shown = useRetainedValue(event);
  return (
    <Sheet open={event !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent>
        {shown ? (
          <>
            <SheetHeader>
              <SheetTitle>
                {`${shown.action === 'denied' ? '拒绝' : shown.action} · ${
                  shown.vaultId ?? '可见知识库清单'
                }`}
              </SheetTitle>
              <SheetDescription>
                {[
                  shown.username ?? '已删除账号',
                  formatEventTime(shown.occurredAt),
                  shown.action === 'denied' ? '被拒绝' : '成功',
                ].join(' · ')}
              </SheetDescription>
            </SheetHeader>
            <Evidence
              event={shown}
              vaultName={shown.vaultId === null ? null : (vaultNames.get(shown.vaultId) ?? null)}
            />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
