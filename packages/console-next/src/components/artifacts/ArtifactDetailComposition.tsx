/**
 * @file 装配包详情组成面板
 * @desc 宽屏（min-[1100px]）两列：插件（含按目录前缀汇总体积）与裁剪（config 标量展开，disable 一行）。
 * @author felix
 */
import { BlocksIcon, FilterIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { ArtifactComposition } from '@/contracts/artifacts';
import { expandTrimConfigScalars, pluginPackedSize } from '@/lib/artifact-detail';
import { formatBytes } from '@/lib/format';

export function ArtifactDetailComposition({ composition }: { composition: ArtifactComposition }) {
  const { plugins, trims, files } = composition;

  return (
    <div className="grid min-[1100px]:grid-cols-2 gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <BlocksIcon size={14} aria-hidden="true" />
          {`插件集合 · ${plugins.length} 个`}
        </h3>
        {plugins.length === 0 ? (
          <p className="text-xs text-muted-foreground">未打包插件。</p>
        ) : (
          <ul className="overflow-hidden rounded-md border">
            {plugins.map((plugin) => {
              const packed = pluginPackedSize(files, plugin.name);
              return (
                <li
                  key={plugin.name}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2.5 text-sm last:border-b-0"
                >
                  <span className="min-w-0 truncate font-mono text-xs">{plugin.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{plugin.version}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                    {packed === null ? '—' : formatBytes(packed)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <FilterIcon size={14} aria-hidden="true" />
          {`裁剪规则 · ${trims.length} 条`}
        </h3>
        {trims.length === 0 ? (
          <p className="text-xs text-muted-foreground">未配置裁剪。</p>
        ) : (
          <ul className="overflow-hidden rounded-md border">
            {trims.map((trim) => {
              const scalars = trim.action === 'config' ? expandTrimConfigScalars(trim.config) : [];
              return (
                <li
                  key={`${trim.id}:${trim.action}`}
                  className="border-b px-3 py-2.5 text-sm last:border-b-0"
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 truncate font-mono text-xs">{trim.id}</span>
                    <Badge className="ml-auto shrink-0">
                      {trim.action === 'disable' ? '禁用' : '配置'}
                    </Badge>
                  </div>
                  {scalars.length > 0 ? (
                    <dl className="mt-2 flex flex-col gap-1 text-xs">
                      {scalars.map((row) => (
                        <div key={row.key} className="flex gap-2">
                          <dt className="shrink-0 font-mono text-muted-foreground">{row.key}</dt>
                          <dd className="min-w-0 break-all font-mono">{row.display}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
