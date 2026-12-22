/**
 * @file 云端服务版本卡
 * @desc 展示云端验收进度，仅允许切换到已验收的发布版本。
 * @author TraeCode
 */
import { useEffect, useMemo, useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import { toast } from 'sonner';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  approveCloudRuntime,
  retryCloudRuntimePreparation,
  type CloudRuntimePreparation,
} from '@/contracts/cloud-homes';
import type { RemoteStatus } from '@/hooks/useRemoteData';
import { toActionError } from '@/lib/action-error';

const PREPARATION_LABELS = {
  pending: '待准备',
  preparing: '验收中',
  ready: '可切换',
  failed: '验收失败',
};
const PREPARATION_ERRORS: Record<string, string> = {
  runtime_image_missing: '云主机缺少运行镜像',
  runtime_install_failed: '安装官方云运行时失败',
  install_version_mismatch: '安装结果与发布版本不一致',
  probe_control_plane_unavailable: '无法读取控制面验收配置',
  probe_artifact_missing: '缺少已登记的企业装配包',
  probe_artifact_changed: '验收期间企业装配包发生变化',
  probe_materialize_failed: '企业配置装配验证失败',
  probe_web_failed: 'Web 启动或登录入口验证失败',
};

type PreparationBadgeVariant = 'ok' | 'warn' | 'danger' | 'outline';

function preparationBadgeVariant(
  row: CloudRuntimePreparation,
  approved: string | null,
): PreparationBadgeVariant {
  if (row.desktopVersion === approved) return 'ok';
  if (row.status === 'ready') return 'outline';
  if (row.status === 'failed') return 'danger';
  return 'warn';
}

function preparationLabel(row: CloudRuntimePreparation, approved: string | null): string {
  if (row.desktopVersion === approved) return '当前版本';
  return PREPARATION_LABELS[row.status];
}

export function RuntimeApproveCard({
  approved,
  preparations,
  preparationStatus,
  status,
  refreshing,
  onRefresh,
  onPreparationRetry,
  onDone,
}: {
  approved: string | null;
  preparations: CloudRuntimePreparation[];
  preparationStatus: RemoteStatus;
  status: RemoteStatus;
  refreshing: boolean;
  onRefresh: () => void;
  onPreparationRetry: () => void;
  onDone: () => void;
}) {
  const [pick, setPick] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const ready = status === 'ready';
  const versionsReady = preparationStatus === 'ready';

  const switchable = useMemo(
    () =>
      preparations
        .filter((row) => row.status === 'ready' && row.desktopVersion !== approved)
        .map((row) => row.desktopVersion),
    [preparations, approved],
  );

  useEffect(() => {
    if (pick && !switchable.includes(pick)) {
      setPick(null);
    }
  }, [pick, switchable]);

  const request = useMemo<DangerRequest | null>(() => {
    if (!confirming || !pick) return null;
    return {
      title: `切换到 ${pick}`,
      confirmLabel: '切换',
      successMessage: '已切换云端服务版本',
      impacts: ['空闲账号马上重启并换上这个版本。', '正在会话里的账号先保持原版本，空闲后再换。'],
      run: async () => {
        await approveCloudRuntime(pick);
      },
    };
  }, [confirming, pick]);

  const canSwitch = ready && versionsReady && switchable.length > 0;
  const selectPlaceholder = versionsReady && !canSwitch ? '暂无已验收版本可切换' : '选择版本';

  const retry = async (version: string) => {
    setRetrying(version);
    try {
      await retryCloudRuntimePreparation(version);
      onPreparationRetry();
    } catch (error) {
      toast.error(toActionError(error).message);
    } finally {
      setRetrying(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>云端服务版本</CardTitle>
          <CardDescription>已验收的版本才可切换</CardDescription>
        </div>
        <CardAction>
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={onRefresh}
            aria-busy={refreshing}
          >
            <RefreshCwIcon className={refreshing ? 'animate-spin' : undefined} />
            刷新
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-2">
          <div className="rounded-md bg-background px-3 py-2.5">
            <div className="text-meta text-muted-foreground">当前版本</div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-title font-semibold">
                {ready ? (approved ?? '未设置') : '—'}
              </span>
              {approved ? <Badge variant="ok">正在使用</Badge> : null}
            </div>
          </div>
          <div className="min-w-0 rounded-md bg-background px-3 py-2.5">
            <div className="text-meta text-muted-foreground">切换到已验收版本</div>
            <div className="mt-1 flex min-w-0 items-center gap-2">
              <Select
                value={pick ?? undefined}
                onValueChange={(v) => setPick(v)}
                disabled={!canSwitch}
              >
                <SelectTrigger className="min-w-0 flex-1" aria-label="切换到已验收版本">
                  <SelectValue placeholder={selectPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {switchable.map((v) => (
                    <SelectItem key={v} value={v}>
                      <span className="font-mono text-xs">{v}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" disabled={!canSwitch || !pick} onClick={() => setConfirming(true)}>
                切换
              </Button>
            </div>
          </div>
        </div>

        {status === 'error' && <p>当前云端版本加载失败，请刷新重试。</p>}
        {preparationStatus === 'loading' && <p>正在加载验收状态…</p>}
        {preparationStatus === 'error' && <p>验收状态加载失败，请刷新重试。</p>}
        {preparationStatus === 'forbidden' && <p>无权查看验收状态。</p>}
        {versionsReady ? (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-meta font-semibold">发布版本</h3>
              <span className="text-xs text-muted-foreground">{preparations.length} 个版本</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {preparations.map((row) => (
                <div
                  key={row.desktopVersion}
                  className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <span className="block truncate font-mono text-meta" title={row.desktopVersion}>
                      {row.desktopVersion}
                    </span>
                    {row.status === 'failed' ? (
                      <span
                        className="mt-0.5 block truncate text-xs text-danger"
                        title={PREPARATION_ERRORS[row.error] ?? '云端验收失败'}
                      >
                        {PREPARATION_ERRORS[row.error] ?? '云端验收失败'}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant={preparationBadgeVariant(row, approved)}>
                      {preparationLabel(row, approved)}
                    </Badge>
                    {row.status === 'failed' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={retrying !== null || refreshing}
                        onClick={() => void retry(row.desktopVersion)}
                      >
                        重试
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
      <DangerConfirm
        request={request}
        onClose={() => setConfirming(false)}
        onDone={() => {
          setConfirming(false);
          onDone();
        }}
      />
    </Card>
  );
}
