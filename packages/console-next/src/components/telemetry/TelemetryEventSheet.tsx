/**
 * @file 遥测事件详情
 * @desc 原型 telemetry.html tpl-event：关键值（时间、级别、事件码、桌面版本、会话、服务、接收时间）
 *   + 事件属性 / 运行环境两组属性 + 原始事件 JSON（可复制）+ 拉取口径说明。上报不含设备标识，原型的设备与租户
 *   字段不渲染。server 不滚动清理遥测，「最近 200 条」只是列表拉取口径。
 *   只读详情无常驻脚（§8.5）
 * @author TraeCode
 */
import { CopyIcon, InfoIcon } from 'lucide-react';
import { toast } from 'sonner';

import { KeyValueList } from '@/components/common/KeyValueList';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { TELEMETRY_LIMIT, type TelemetryEvent } from '@/contracts/telemetry';
import { useRetainedValue } from '@/hooks/useRetainedValue';
import { copyText } from '@/lib/copy-text';
import { formatCount, formatEventTime } from '@/lib/format';
import { TELEMETRY_LEVEL } from '@/lib/status';
import { splitAttributes, telemetryView, type AttributeEntry } from '@/lib/telemetry';

function AttributeSection({ title, entries }: { title: string; entries: AttributeEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <KeyValueList
        items={entries.map(([key, value]) => ({ label: key, value: value || null, mono: true }))}
      />
    </section>
  );
}

function Detail({ event, storedTotal }: { event: TelemetryEvent; storedTotal: number | null }) {
  const view = telemetryView(event);
  const level = TELEMETRY_LEVEL[view.level];
  const attributes = splitAttributes(event.attributes);
  const raw = JSON.stringify(event, null, 2);

  return (
    <SheetBody>
      <KeyValueList
        items={[
          { label: '时间', value: formatEventTime(view.at), mono: true },
          {
            label: '级别',
            value: (
              <span className="inline-flex items-center gap-2">
                <Badge variant={level.tone}>{level.label}</Badge>
                {event.severity ? (
                  <span className="font-mono text-xs text-muted-foreground">{event.severity}</span>
                ) : null}
              </span>
            ),
          },
          { label: '事件码', value: view.code, mono: true },
          { label: '桌面版本', value: view.version, mono: true },
          { label: '会话', value: view.sessionId, mono: true, copy: view.sessionId ?? undefined },
          { label: '服务', value: event.serviceName, mono: true },
          { label: '接收时间', value: formatEventTime(event.receivedAt), mono: true },
        ]}
      />
      <AttributeSection title="事件属性" entries={attributes.event} />
      <AttributeSection title="运行环境" entries={attributes.env} />
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium text-muted-foreground">原始事件</h3>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              void copyText(raw)
                .then(() => toast.success('已复制事件 JSON'))
                .catch(() => toast.error('复制失败'));
            }}
          >
            <CopyIcon />
            复制 JSON
          </Button>
        </div>
        <pre className="max-h-80 overflow-auto rounded-md bg-muted/50 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
          {raw}
        </pre>
      </section>
      <Alert>
        <InfoIcon />
        <AlertBody>
          <AlertTitle>{`列表只取最近 ${TELEMETRY_LIMIT} 条`}</AlertTitle>
          <AlertDescription>
            {`更早的事件仍保留在服务端${
              storedTotal !== null ? `（库内共 ${formatCount(storedTotal)} 条）` : ''
            }，遥测接口不支持翻页拉取，此处看不到。`}
          </AlertDescription>
        </AlertBody>
      </Alert>
    </SheetBody>
  );
}

export function TelemetryEventSheet({
  event,
  storedTotal,
  onClose,
}: {
  event: TelemetryEvent | null;
  storedTotal: number | null;
  onClose: () => void;
}) {
  const shown = useRetainedValue(event);
  const view = shown ? telemetryView(shown) : null;
  return (
    <Sheet open={event !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent>
        {shown && view ? (
          <>
            <SheetHeader>
              <SheetTitle>{view.code}</SheetTitle>
              <SheetDescription>
                {[
                  formatEventTime(view.at),
                  view.version ?? '未知版本',
                  TELEMETRY_LEVEL[view.level].label,
                ].join(' · ')}
              </SheetDescription>
            </SheetHeader>
            <Detail event={shown} storedTotal={storedTotal} />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
