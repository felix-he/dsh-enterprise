/**
 * @file 扩展详情能力区
 * @desc 插件 dshhub 声明能力、出现位置、网络白名单与关联包列表。
 * @author TraeCode
 */
import { Badge } from '@/components/ui/badge';
import type { ExtensionDetailVersion } from '@/contracts/catalog';
import { dshhubCapabilities, dshhubSurfaces, networkHosts } from '@/lib/catalog-view';

function StringListOrMuted({
  items,
  emptyLabel,
  mono,
}: {
  items: string[];
  emptyLabel: string;
  mono?: boolean;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => (
        <li key={item} className={mono ? 'font-mono text-xs' : 'text-sm'}>
          {mono ? item : <Badge variant="outline">{item}</Badge>}
        </li>
      ))}
    </ul>
  );
}

export function ExtensionSheetCapability({ version }: { version: ExtensionDetailVersion }) {
  const capabilities = dshhubCapabilities(version.dshhub);
  const surfaces = dshhubSurfaces(version.dshhub);
  const hosts = networkHosts(version.dshhub);
  const siblings = version.siblingPackages?.filter((name) => name.length > 0) ?? [];

  return (
    <div className="flex w-full flex-col gap-5 text-sm">
      <section>
        <p className="text-xs text-muted-foreground">声明能力</p>
        <div className="mt-2">
          <StringListOrMuted items={capabilities} emptyLabel="未声明" />
        </div>
      </section>
      <section>
        <p className="text-xs text-muted-foreground">出现位置</p>
        <div className="mt-2">
          <StringListOrMuted items={surfaces} emptyLabel="未声明" />
        </div>
      </section>
      <section>
        <p className="text-xs text-muted-foreground">网络白名单</p>
        <div className="mt-2">
          <StringListOrMuted items={hosts} emptyLabel="未声明网络白名单" mono />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">网络白名单只作呈现，不拦截访问。</p>
      </section>
      {siblings.length > 0 ? (
        <section>
          <p className="text-xs text-muted-foreground">关联包</p>
          <ul className="mt-2 flex flex-col gap-1">
            {siblings.map((name) => (
              <li key={name} className="font-mono text-xs">
                {name}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
