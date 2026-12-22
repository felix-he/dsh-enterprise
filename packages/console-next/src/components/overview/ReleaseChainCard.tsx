/**
 * @file 发布链卡
 * @desc 原型 index.html「发布链」：内容 → 装配包 → 桌面当前下发 → 终端覆盖。装配包节点在存在
 *   「适配锚落后」阻断时为 danger；终端覆盖无数据来源（能力键 terminalCoverage），值为「—」并标接口待补齐。
 *   卡头徽标为阻断总数（含尚未封装）
 * @author TraeCode
 */
import { CapabilityGap } from '@/components/common/CapabilityGap';
import { Chain, type ChainNode } from '@/components/common/Chain';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CAPABILITIES } from '@/config/capabilities';

import type { OverviewModel } from './model';

function nodes(model: OverviewModel): ChainNode[] {
  const drafts = model.presetDrafts + model.pluginDrafts;
  const behind = model.blockers.some((b) => b.reason === 'behind');
  const artifact = model.latestArtifact;
  const officialVersion = model.official.kind === 'ok' ? model.official.data.official.version : '—';
  return [
    {
      key: 'content',
      label: '内容',
      tone: drafts > 0 ? 'warn' : 'ok',
      value: drafts > 0 ? `${drafts} 条待发` : '无待发',
      meta: `专家 ${model.presetDrafts} · 插件 ${model.pluginDrafts}`,
    },
    {
      key: 'artifact',
      label: '装配包',
      tone: behind ? 'danger' : artifact ? 'ok' : 'neutral',
      value: artifact?.version ?? '未登记',
      meta: artifact ? `锚定桌面 ${model.anchor ?? '—'}` : '尚无已登记装配包',
    },
    {
      key: 'desktop',
      label: '桌面 当前下发',
      tone: model.current ? 'ok' : 'neutral',
      value: model.current?.version ?? '未下发',
      meta: `官方最新 ${officialVersion}`,
    },
    {
      key: 'terminal',
      label: '终端覆盖',
      tone: 'neutral',
      value: '—',
      meta: '终端在线与版本分布',
      badge: CAPABILITIES.terminalCoverage ? undefined : (
        <CapabilityGap reason="需要终端覆盖接口 GET /api/admin/terminals/coverage（在线数与版本分布）" />
      ),
    },
  ];
}

export function ReleaseChainCard({ model }: { model: OverviewModel | null }) {
  const blockers = model?.blockers.length ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>发布链</h2>
        </CardTitle>
        <CardDescription>
          内容 → 装配包 → 桌面 → 终端；任一环不满足，下一环的发布即被拦截
        </CardDescription>
        {model ? (
          <CardAction>
            {blockers > 0 ? (
              <Badge variant="danger">{`${blockers} 处阻断`}</Badge>
            ) : (
              <Badge variant="ok">无阻断</Badge>
            )}
          </CardAction>
        ) : null}
      </CardHeader>
      {model ? (
        <Chain label="发布链" nodes={nodes(model)} />
      ) : (
        <div className="flex gap-2 p-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20 flex-1" />
          ))}
        </div>
      )}
    </Card>
  );
}
