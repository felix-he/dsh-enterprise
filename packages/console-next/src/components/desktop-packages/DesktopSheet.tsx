/**
 * @file 桌面版本详情
 * @desc 只读 Sheet：登记事实与发布前置两项检查。不画终端分布、不画操作时间线（没有对应接口）。
 *   下载中的进度与「下载并封装」卡共用口径：不定态，且不重复「接口待补齐」徽标
 * @author TraeCode
 */
import { KeyValueList } from '@/components/common/KeyValueList';
import { ListItem } from '@/components/common/ListItem';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { DesktopPackage } from '@/contracts/desktop';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { formatCount, formatRecordTime } from '@/lib/format';
import {
  packageSize,
  publishGate,
  releaseChecks,
  revisionLabel,
  sourceLabel,
} from '@/lib/desktop-view';
import { DESKTOP_STATUS } from '@/lib/status';
import { TriangleAlertIcon } from 'lucide-react';

export function DesktopSheet({
  pkg,
  anchor,
  onClose,
}: {
  pkg: DesktopPackage | null;
  anchor: string | null;
  onClose: () => void;
}) {
  const shown = useRetainedValue(pkg);
  const checks = shown && shown.status === 'pending' ? releaseChecks(shown, anchor) : [];
  const gate = shown ? publishGate(shown, anchor) : null;
  const word = shown ? DESKTOP_STATUS[shown.status] : null;
  const sha = shown?.enterpriseSha512 || shown?.exeSha512 || null;
  const bytes = shown ? (shown.enterpriseSize ?? shown.exeSize) : 0;

  return (
    <Sheet open={pkg !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent>
        {shown && word ? (
          <>
            <SheetHeader>
              <SheetTitle>{`桌面 ${shown.version}`}</SheetTitle>
              <SheetDescription>
                {`${sourceLabel(shown.source)} · ${word.label}${
                  shown.isCurrent ? ' · 当前下发' : ''
                }${revisionLabel(shown.revision) ? ` · 修订 ${revisionLabel(shown.revision)}` : ''}`}
              </SheetDescription>
            </SheetHeader>
            <SheetBody>
              <KeyValueList
                items={[
                  { label: '版本', value: shown.version, mono: true, copy: shown.version },
                  { label: '来源', value: sourceLabel(shown.source) },
                  {
                    label: '状态',
                    value: (
                      <Badge variant={word.tone}>
                        {shown.isCurrent ? `${word.label} · 当前下发` : word.label}
                      </Badge>
                    ),
                  },
                  {
                    label: '大小',
                    value: packageSize(shown)
                      ? `${formatCount(bytes)} B（${packageSize(shown)}）`
                      : null,
                    mono: true,
                  },
                  {
                    label: 'SHA-512',
                    value: sha,
                    mono: true,
                    copy: sha,
                  },
                  {
                    label: '企业路径',
                    value:
                      shown.enterprisePath ??
                      (shown.status === 'downloading' ? '封装完成后生成' : null),
                    mono: shown.enterprisePath !== null,
                    copy: shown.enterprisePath,
                  },
                  {
                    label: '创建 / 更新',
                    value: `${formatRecordTime(shown.createdAt)} / ${formatRecordTime(shown.updatedAt)}`,
                    mono: true,
                  },
                ]}
              />
              {shown.status === 'downloading' || shown.packaging?.inFlight ? (
                <div className="flex flex-col gap-2">
                  <Progress value={null} aria-label="下载与封装进度不可用" />
                  <p className="text-xs text-muted-foreground">进度不可用（接口待补齐）</p>
                </div>
              ) : null}
              {shown.status === 'failed' ? (
                <Alert variant="danger">
                  <TriangleAlertIcon />
                  <AlertBody>
                    <AlertTitle>下载失败</AlertTitle>
                    <AlertDescription>
                      {shown.packaging?.lastError ??
                        '不影响当前下发。若这是官方最新版，可以重新纳入。'}
                    </AlertDescription>
                  </AlertBody>
                </Alert>
              ) : null}
              {shown.status !== 'failed' &&
              !shown.packaging?.inFlight &&
              shown.packaging?.lastError ? (
                <Alert variant="danger">
                  <TriangleAlertIcon />
                  <AlertBody>
                    <AlertTitle>封装失败</AlertTitle>
                    <AlertDescription>{shown.packaging.lastError}</AlertDescription>
                  </AlertBody>
                </Alert>
              ) : null}
              {gate === 'behind' ? (
                <Alert variant="danger">
                  <TriangleAlertIcon />
                  <AlertBody>
                    <AlertTitle>当前不可发布</AlertTitle>
                    <AlertDescription>
                      {`发布会因「适配锚落后」被拒绝。先登记一个锚定 ${shown.version} 或更高桌面版本的装配包。`}
                    </AlertDescription>
                  </AlertBody>
                </Alert>
              ) : null}
              {checks.length > 0 ? (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">发布前置检查</p>
                  <ul className="mt-2 overflow-hidden rounded-md border">
                    {checks.map((item) => (
                      <ListItem
                        key={item.key}
                        tone={item.tone}
                        title={item.title}
                        desc={item.desc}
                        action={
                          <Badge variant={item.passed ? 'ok' : 'danger'}>
                            {item.passed ? '通过' : '未通过'}
                          </Badge>
                        }
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
            </SheetBody>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
