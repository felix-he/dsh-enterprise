/**
 * @file 发布、回退、重新封装与登记适配装配包
 * @desc 发布与回退走 AlertDialog，影响面写在确认框里。适配锚落后不提交发布，改为去登记。
 *   回退目标由版本行或当前下发卡指定（仍保留企业包的已发布版本）。登记走服务端一键接口
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import { Alert, AlertBody, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  publishDesktopPackage,
  registerAdaptedArtifact,
  repackageDesktopPackage,
  rollbackDesktopPackage,
  type DesktopPackage,
} from '@/contracts/desktop';
import { publishGate } from '@/lib/desktop-view';
import { TriangleAlertIcon } from 'lucide-react';

export function PublishDialog({
  pkg,
  anchor,
  onClose,
  onDone,
  onRegister,
}: {
  pkg: DesktopPackage | null;
  anchor: string | null;
  onClose: () => void;
  onDone: () => void;
  onRegister: (version: string) => void;
}) {
  const gate = pkg ? publishGate(pkg, anchor) : null;
  const request = useMemo<DangerRequest | null>(() => {
    if (!pkg || gate !== 'ready') return null;
    const version = pkg.version;
    return {
      title: `发布 ${version} 为当前下发`,
      tone: 'destructive',
      confirmLabel: `发布 ${version}`,
      successMessage: '桌面版本已发布',
      impacts: [
        '发布后该版本对全部终端可见，并成为当前下发。',
        '分发链接与升级通道同时改指向该版本。',
        '已经装上更高版本的终端不会因为这次发布而降级。',
      ],
      run: async () => {
        await publishDesktopPackage(version);
      },
    };
  }, [pkg, gate]);

  return (
    <>
      <DangerConfirm request={request} onClose={onClose} onDone={onDone} />
      <Dialog open={gate === 'behind'} onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>当前不满足发布条件</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Alert variant="danger">
              <TriangleAlertIcon />
              <AlertBody>
                <AlertTitle>适配锚落后</AlertTitle>
                <AlertDescription>
                  {`适配锚 ${anchor ?? '—'} 低于待发布版本 ${pkg?.version ?? '—'}，服务端会以「适配锚落后」拒绝。`}
                </AlertDescription>
              </AlertBody>
            </Alert>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              关闭
            </Button>
            {pkg ? <Button onClick={() => onRegister(pkg.version)}>去登记适配装配包</Button> : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RollbackDialog({
  version,
  currentVersion,
  onClose,
  onDone,
}: {
  version: string | null;
  currentVersion: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!version) return null;
    const from = currentVersion ? `从 ${currentVersion} ` : '';
    return {
      title: `将当前下发${from}回退到 ${version}`,
      tone: 'destructive',
      confirmLabel: `回退到 ${version}`,
      successMessage: '当前下发已回退',
      impacts: [
        '回退只切换下发指针，不删除安装包。',
        '尚未升级到新版的用户，分发链接与升级通道会改发该版本。',
        '已升级到新版的用户无法降级，只能再发布更新的版本向前修复。',
      ],
      run: async () => {
        await rollbackDesktopPackage(version);
      },
    };
  }, [version, currentVersion]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}

export function GenerateArtifactConfirm({
  version,
  onClose,
  onDone,
}: {
  version: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!version) return null;
    return {
      title: '生成装配包',
      confirmLabel: '生成装配包',
      successMessage: (result: unknown) => {
        const body = result as { idempotent?: boolean };
        return body.idempotent ? '内容与桌面版本锚未变，未登记新版本' : '装配包已生成并登记';
      },
      impacts: [
        '按当前镜像内的插件代码编译并登记，成功后立即成为全员最新。',
        `桌面版本锚为当前下发 ${version}。`,
        '插件目录内容与桌面版本锚均未变时，不登记新版本。',
      ],
      run: () => registerAdaptedArtifact(version),
    };
  }, [version]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}

export function RegisterConfirm({
  version,
  onClose,
  onDone,
}: {
  version: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!version) return null;
    return {
      title: `登记适配 ${version} 的装配包`,
      confirmLabel: '登记适配装配包',
      successMessage: (result: unknown) => {
        const body = result as { idempotent?: boolean };
        return body.idempotent ? '内容与桌面版本锚未变，未登记新版本' : '适配装配包已登记';
      },
      impacts: [
        '先按当前部署代码编译插件，再装配并登记。',
        '登记成功后，不高于该适配锚的桌面版本不再因「适配锚落后」被拒绝。',
        '插件目录内容与桌面版本锚均未变时，不登记新版本。',
        '红线扫描未通过时不会登记。',
      ],
      run: () => registerAdaptedArtifact(version),
    };
  }, [version]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}

function repackageImpacts(pkg: DesktopPackage): string[] {
  if (pkg.status === 'pending') {
    return [
      '修订号加 1，用当前环境配置重打企业包。',
      '打完包后仍是待发布，不会自动成为当前下发。',
      '登记在案的官方安装包不会重新下载。',
    ];
  }
  if (pkg.isCurrent) {
    return [
      '版本号不变。正在下载这个版本的人会拿到新文件。',
      '已经装上这个桌面版本的终端不会因此升级。',
      '启动器会改用新的修订。',
    ];
  }
  return [
    '修订号加 1，这个版本的安装包换成新文件。',
    '当前下发和启动器通道不受影响。',
    '登记在案的官方安装包不会重新下载。',
  ];
}

export function RepackageConfirm({
  pkg,
  onClose,
  onDone,
  onAttemptFailed,
}: {
  pkg: DesktopPackage | null;
  onClose: () => void;
  onDone: () => void;
  /** 失败后重拉列表，更新 packaging.lastError */
  onAttemptFailed: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!pkg) return null;
    const version = pkg.version;
    return {
      title: `重新封装 ${version}`,
      confirmLabel: `重新封装 ${version}`,
      successMessage: '桌面企业包已重新封装',
      impacts: repackageImpacts(pkg),
      run: async () => {
        try {
          await repackageDesktopPackage(version);
        } catch (err) {
          onAttemptFailed();
          throw err;
        }
      },
    };
  }, [pkg, onAttemptFailed]);
  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
