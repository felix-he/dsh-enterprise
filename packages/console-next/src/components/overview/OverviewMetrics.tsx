/**
 * @file 总览指标
 * @desc 原型 index.html .metrics 四卡：待发布内容、发布阻断、官方新版、知识库待装载（替代原型的
 *   「凭据将过期」）。四列栅格 gap 16，视口 ≤ 1360px 两列、≤ 900px 单列（原型断点）
 * @author TraeCode
 */
import { MetricCard } from '@/components/common/MetricCard';
import type { OfficialInclusion } from '@/lib/governance';

import type { OverviewModel } from './model';

const INCLUSION_TEXT: Record<OfficialInclusion, string> = {
  'not-included': '尚未纳入',
  downloading: '已纳入下载中',
  pending: '已纳入待发布',
  published: '已发布',
  current: '即当前下发版本',
  failed: '纳入失败',
};

function blockerHint(model: OverviewModel): string {
  const [first] = model.blockers;
  if (!first) return '待发布版本均可发布';
  const reason = first.reason === 'behind' ? '适配锚未跟上' : '尚未封装';
  const more = model.blockers.length > 1 ? ` 等 ${model.blockers.length} 项` : '';
  return `桌面 ${first.version} ${reason}${more}`;
}

function officialMetric(model: OverviewModel): { value: string; hint: string } {
  const { official, current } = model;
  if (official.kind === 'unreachable') return { value: '—', hint: '官方源不可达' };
  if (official.kind === 'forbidden') return { value: '—', hint: '当前账号无权查看' };
  const text = INCLUSION_TEXT[official.inclusion];
  return {
    value: official.data.official.version,
    hint: official.inclusion === 'current' ? text : `${text} · 当前下发 ${current?.version ?? '—'}`,
  };
}

function vaultMetric(model: OverviewModel): { value: string; hint: string; count: number | null } {
  if (model.vaults === null) return { value: '—', hint: '知识库数据未加载', count: null };
  const unloaded = model.vaults.filter((v) => v.indexedAt === null);
  const [first] = unloaded;
  if (!first) return { value: '0', hint: '全部知识库已装载', count: 0 };
  const more = unloaded.length > 1 ? ` 等 ${unloaded.length} 个` : '';
  return {
    value: String(unloaded.length),
    hint: `${first.vaultId}${more} 尚未装载`,
    count: unloaded.length,
  };
}

export function OverviewMetrics({ model }: { model: OverviewModel | null }) {
  const loading = model === null;
  const drafts = model ? model.presetDrafts + model.pluginDrafts : 0;
  const blockers = model?.blockers.length ?? 0;
  const official = model ? officialMetric(model) : { value: '—', hint: '' };
  const vault = model ? vaultMetric(model) : { value: '—', hint: '', count: null };

  return (
    <section
      aria-label="关键指标"
      className="grid grid-cols-4 gap-4 max-[1360px]:grid-cols-2 max-[900px]:grid-cols-1"
    >
      <MetricCard
        label="待发布内容"
        dot={drafts > 0 ? 'warn' : 'ok'}
        value={String(drafts)}
        unit="条"
        hint={model ? `专家 ${model.presetDrafts} · 插件 ${model.pluginDrafts}` : undefined}
        loading={loading}
      />
      <MetricCard
        label="发布阻断"
        dot={blockers > 0 ? 'danger' : 'ok'}
        emphasis={blockers > 0 ? 'danger' : undefined}
        value={String(blockers)}
        unit="项"
        hint={model ? blockerHint(model) : undefined}
        loading={loading}
      />
      <MetricCard
        label="官方新版"
        dot="neutral"
        value={official.value}
        hint={official.hint}
        loading={loading}
      />
      <MetricCard
        label="知识库待装载"
        dot={vault.count ? 'warn' : 'ok'}
        emphasis={vault.count ? 'warn' : undefined}
        value={vault.value}
        unit={vault.count === null ? undefined : '个'}
        hint={vault.hint}
        loading={loading}
      />
    </section>
  );
}
