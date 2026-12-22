/**
 * @file 治理端按镜像内插件编译并登记装配包
 * @desc 确认前拉取服务端 generate-preview 展示桌面版本锚；成功/幂等提示与装配包页、当前下发卡一致。
 * @author TraeCode
 */
import { useMemo, useState } from 'react';
import { Loader2Icon, PackageIcon } from 'lucide-react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { Button } from '@/components/ui/button';
import {
  generateArtifactOnServer,
  getArtifactGeneratePreview,
  type ArtifactGeneratePreview,
} from '@/contracts/artifacts';
import { toActionError } from '@/lib/action-error';

function generateImpacts(preview: ArtifactGeneratePreview): string[] {
  const anchorNote =
    preview.anchorSource === 'current'
      ? `桌面版本锚为当前下发 ${preview.desktopVersion}。`
      : `尚无当前下发，桌面版本锚为已封装里最高的 ${preview.desktopVersion}（由服务端选定）。`;
  return [
    '先按当前部署代码编译插件，再装配并登记；成功后立即成为全员最新。',
    anchorNote,
    '插件目录内容与桌面版本锚均未变时，不登记新版本。',
  ];
}

export function GenerateArtifactButton({
  onDone,
  variant = 'default',
  size = 'sm',
}: {
  onDone: () => void;
  variant?: 'default' | 'outline';
  size?: 'sm' | 'default';
}) {
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<ArtifactGeneratePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const request = useMemo<DangerRequest | null>(() => {
    if (!pending) return null;
    return {
      title: '生成装配包',
      confirmLabel: '生成装配包',
      successMessage: (result: unknown) => {
        const body = result as { idempotent?: boolean };
        return body.idempotent ? '内容与桌面版本锚未变，未登记新版本' : '装配包已生成并登记';
      },
      impacts: generateImpacts(pending),
      run: () => generateArtifactOnServer(),
    };
  }, [pending]);

  const start = () => {
    setLoading(true);
    setLoadError(null);
    void getArtifactGeneratePreview()
      .then((preview) => {
        setPending(preview);
      })
      .catch((err) => {
        setLoadError(toActionError(err).message);
      })
      .finally(() => setLoading(false));
  };

  return (
    <div className="flex items-center gap-2">
      <Button variant={variant} size={size} disabled={loading} onClick={start}>
        {loading ? <Loader2Icon className="animate-spin" /> : <PackageIcon />}
        生成装配包
      </Button>
      {loadError ? (
        <span className="text-meta text-destructive" role="alert">
          {loadError}
        </span>
      ) : null}
      <DangerConfirm request={request} onClose={() => setPending(null)} onDone={onDone} />
    </div>
  );
}
