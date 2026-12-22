/**
 * @file 云 home 行级确认动作
 * @desc 开通、停用、拉起与配置同步走 DangerConfirm。成功提示只说明这次动作的结果。
 * @author TraeCode
 */
import { useMemo } from 'react';

import { DangerConfirm, type DangerRequest } from '@/components/common/FormDialog';
import {
  cloudHomePluginAction,
  materializeCloudHome,
  provisionCloudHome,
  startCloudHome,
  stopCloudHome,
} from '@/contracts/cloud-homes';
import { assertCloudHomeRunning } from '@/lib/cloud-homes-view';

export type CloudHomeAction =
  | { type: 'provision'; username: string }
  | { type: 'stop'; username: string }
  | { type: 'start'; username: string }
  | { type: 'materialize'; username: string }
  | { type: 'plugin-install'; username: string; entryName: string }
  | { type: 'plugin-remove'; username: string; entryName: string };

/**
 * 渲染云 home 危险确认对话框
 */
export function CloudHomeActions({
  action,
  onClose,
  onDone,
}: {
  action: CloudHomeAction | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const request = useMemo<DangerRequest | null>(() => {
    if (!action) return null;
    const { username } = action;
    if (action.type === 'provision') {
      return {
        title: `开通 ${username} 的云 home`,
        confirmLabel: '开通',
        successMessage: `${username} 已开通`,
        impacts: ['为该账号分配端口并拉起云 home 进程。', '若该账号已有 home，将重新拉起。'],
        run: async () => assertCloudHomeRunning(await provisionCloudHome(username)),
      };
    }
    if (action.type === 'stop') {
      return {
        title: `停用 ${username} 的云 home`,
        tone: 'destructive',
        confirmLabel: '停用',
        successMessage: `${username} 已停用`,
        impacts: ['停止容器且不再自动拉起。', '磁盘上的 home 数据保留。', '可随时重新拉起。'],
        run: async () => stopCloudHome(username),
      };
    }
    if (action.type === 'start') {
      return {
        title: `拉起 ${username} 的云 home`,
        confirmLabel: '拉起',
        successMessage: `${username} 已拉起`,
        impacts: ['按云端服务版本启动容器。', '若上次拉起失败，将重试启动流程。'],
        run: async () => assertCloudHomeRunning(await startCloudHome(username)),
      };
    }
    if (action.type === 'materialize') {
      return {
        title: `同步 ${username} 的配置`,
        confirmLabel: '同步配置',
        successMessage: '配置将在空闲后同步',
        impacts: [
          '按该账号当前的专家、模型和凭据重写云端配置。',
          '已装插件、技能和会话保留。',
          '正在进行的会话不中断，空闲后重启才生效。',
        ],
        run: async () => materializeCloudHome(username),
      };
    }
    if (action.type === 'plugin-install') {
      const { entryName } = action;
      return {
        title: `安装 ${entryName}`,
        confirmLabel: '安装',
        successMessage: '插件已安装',
        impacts: [
          `在 ${username} 的云 home 安装市场插件 ${entryName}。`,
          '安装完成后该 home 会重启以加载插件。',
          '仅已发布条目可安装。',
        ],
        run: async () => cloudHomePluginAction(username, { operation: 'install', entryName }),
      };
    }
    if (action.type === 'plugin-remove') {
      const { entryName } = action;
      return {
        title: `卸下 ${entryName}`,
        tone: 'destructive',
        confirmLabel: '卸下',
        successMessage: '插件已卸下',
        impacts: [`从 ${username} 的云 home 移除 ${entryName}。`, '卸下完成后该 home 会重启。'],
        run: async () => cloudHomePluginAction(username, { operation: 'remove', entryName }),
      };
    }
    return null;
  }, [action]);

  return <DangerConfirm request={request} onClose={onClose} onDone={onDone} />;
}
