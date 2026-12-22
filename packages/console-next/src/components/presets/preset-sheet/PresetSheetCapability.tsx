/**
 * @file 专家详情能力阅读区
 * @desc 左 240px 分组列表 + 右侧单条阅读；技能正文、工具参数表、插件摘要。
 * @author TraeCode
 */
import { useRef, useState } from 'react';

import type { PresetVersionDetail } from '@/contracts/catalog';
import { SkillMarkdownView } from '@/components/common/SkillMarkdownView';
import { cn } from '@/lib/utils';
import {
  capabilityPickExists,
  capabilityPickKey,
  defaultCapabilityPick,
  type CapabilityPick,
} from '@/components/presets/preset-sheet/capability-pick';

function ListRow({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        'h-9 w-full truncate rounded-md px-2 text-left text-sm',
        active ? 'bg-secondary' : 'hover:bg-accent',
      )}
      aria-current={active ? 'true' : undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function GroupLabel({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-2 pb-1 pt-3 first:pt-0">
      <p className="text-xs text-muted-foreground">{title}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function EmptyLine({ text }: { text: string }) {
  return <p className="px-2 py-1 text-xs text-muted-foreground">{text}</p>;
}

function CapabilityDetail({
  detail,
  pick,
}: {
  detail: PresetVersionDetail;
  pick: CapabilityPick | null;
}) {
  if (!pick) {
    return <p className="text-sm text-muted-foreground">该版本没有可阅读的能力项</p>;
  }

  if (pick.kind === 'skill') {
    const skill = detail.skills.find((s) => s.name === pick.name);
    if (!skill) return null;
    return <CapabilitySkillDetail skill={skill} />;
  }

  if (pick.kind === 'tool') {
    const tool = detail.tools.find((t) => t.name === pick.name);
    if (!tool) return null;
    return <CapabilityToolDetail tool={tool} />;
  }

  const plugin = detail.plugins.find(
    (p) =>
      p.id === pick.id && p.origin === (pick.kind === 'plugin-bundled' ? 'bundled' : 'runtime'),
  );
  if (!plugin) return null;
  return <CapabilityPluginDetail plugin={plugin} />;
}

function CapabilitySkillDetail({ skill }: { skill: PresetVersionDetail['skills'][number] }) {
  return <SkillMarkdownView properties={skill.properties} body={skill.body} />;
}

function CapabilityToolDetail({ tool }: { tool: PresetVersionDetail['tools'][number] }) {
  return (
    <div className="max-w-[720px]">
      <h2 className="font-mono text-base font-semibold">{tool.name}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{tool.description}</p>
      {tool.pluginId ? (
        <p className="mt-1 text-xs text-muted-foreground">归属插件：{tool.pluginId}</p>
      ) : null}
      {tool.parameters.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">无参数声明</p>
      ) : (
        <table className="mt-4 w-full text-left text-sm">
          <thead>
            <tr className="text-muted-foreground">
              <th className="pb-1 pr-2 font-medium">名</th>
              <th className="pb-1 pr-2 font-medium">类型</th>
              <th className="pb-1 pr-2 font-medium">必填</th>
              <th className="pb-1 font-medium">说明</th>
            </tr>
          </thead>
          <tbody>
            {tool.parameters.map((param) => (
              <tr key={param.name} className="border-t">
                <td className="py-1 pr-2 font-mono text-xs">{param.name}</td>
                <td className="py-1 pr-2 font-mono text-xs">{param.type}</td>
                <td className="py-1 pr-2 text-xs">{param.required ? '是' : '否'}</td>
                <td className="py-1 text-xs">{param.description || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CapabilityPluginDetail({ plugin }: { plugin: PresetVersionDetail['plugins'][number] }) {
  return (
    <div className="max-w-[720px] text-sm">
      <p className="font-mono text-xs">{plugin.id}</p>
      <p className="mt-2 font-mono text-xs text-muted-foreground">{plugin.packageName}</p>
      {plugin.role ? <p className="mt-2">角色：{plugin.role}</p> : null}
      {plugin.configSummary ? (
        <p className="mt-2 text-muted-foreground">{plugin.configSummary}</p>
      ) : null}
    </div>
  );
}

export function PresetSheetCapability({ detail }: { detail: PresetVersionDetail }) {
  const [pick, setPick] = useState<CapabilityPick | null>(null);
  const lastPresetIdRef = useRef<string | null>(null);
  const lastVersionRef = useRef<string | null>(null);

  const presetId = detail.presetId;
  const version = detail.version;

  if (lastPresetIdRef.current !== presetId) {
    lastPresetIdRef.current = presetId;
    lastVersionRef.current = version;
    const next = defaultCapabilityPick(detail);
    const nextKey = next ? capabilityPickKey(next) : null;
    const pickKey = pick ? capabilityPickKey(pick) : null;
    if (pickKey !== nextKey) setPick(next);
  } else if (lastVersionRef.current !== version) {
    lastVersionRef.current = version;
    if (!pick || !capabilityPickExists(detail, pick)) {
      const next = defaultCapabilityPick(detail);
      const nextKey = next ? capabilityPickKey(next) : null;
      const pickKey = pick ? capabilityPickKey(pick) : null;
      if (pickKey !== nextKey) setPick(next);
    }
  } else if (pick === null) {
    const next = defaultCapabilityPick(detail);
    if (next) setPick(next);
  }

  const bundled = detail.plugins.filter((p) => p.origin === 'bundled');
  const runtime = detail.plugins.filter((p) => p.origin === 'runtime');

  const toolsEmptyText =
    detail.toolsManifest === 'invalid'
      ? '工具清单无法读取'
      : detail.toolsManifest === 'absent'
        ? '该版本未携带工具清单'
        : '该版本没有包内工具';

  const activeKey = pick ? capabilityPickKey(pick) : null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="w-[240px] shrink-0 overflow-y-auto border-r p-2">
        <GroupLabel title="技能" />
        {detail.skills.length === 0 ? (
          <EmptyLine text="该版本没有包内技能" />
        ) : (
          detail.skills.map((skill) => (
            <ListRow
              key={skill.name}
              label={skill.name}
              active={activeKey === capabilityPickKey({ kind: 'skill', name: skill.name })}
              onClick={() => setPick({ kind: 'skill', name: skill.name })}
            />
          ))
        )}

        <GroupLabel title="工具" />
        {detail.toolsManifest === 'invalid' || detail.tools.length === 0 ? (
          <EmptyLine text={toolsEmptyText} />
        ) : (
          detail.tools.map((tool) => (
            <ListRow
              key={tool.name}
              label={tool.name}
              active={activeKey === capabilityPickKey({ kind: 'tool', name: tool.name })}
              onClick={() => setPick({ kind: 'tool', name: tool.name })}
            />
          ))
        )}

        <GroupLabel title="包内插件" />
        {bundled.length === 0 ? (
          <EmptyLine text="该版本未声明包内插件" />
        ) : (
          bundled.map((plugin) => (
            <ListRow
              key={plugin.id}
              label={plugin.id}
              active={activeKey === capabilityPickKey({ kind: 'plugin-bundled', id: plugin.id })}
              onClick={() => setPick({ kind: 'plugin-bundled', id: plugin.id })}
            />
          ))
        )}

        <GroupLabel title="官方运行时插件" hint="实现在桌面运行时，本版本不携带工具参数。" />
        {runtime.length === 0 ? (
          <EmptyLine text="该版本未声明官方运行时插件" />
        ) : (
          runtime.map((plugin) => (
            <ListRow
              key={plugin.id}
              label={plugin.id}
              active={activeKey === capabilityPickKey({ kind: 'plugin-runtime', id: plugin.id })}
              onClick={() => setPick({ kind: 'plugin-runtime', id: plugin.id })}
            />
          ))
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <CapabilityDetail detail={detail} pick={pick} />
      </div>
    </div>
  );
}
