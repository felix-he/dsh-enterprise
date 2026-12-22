/**
 * @file 唯一路由表
 * @desc 导航项与 config/nav.ts 的 NAV_GROUPS 对齐；对象详情是所属导航项的附加路径，不新增侧栏项。
 *   本期无角色守卫
 *   （§9.1）：admin 与 user 的路由集合完全相同，无 guard 字段，不写角色分支。
 *   各页 React.lazy 按需加载（§2.4 / §5.5）；Suspense 兜底在 AppShell 内，不在本文件。
 * @author felix
 */
import { lazy, type ComponentType, type ReactNode } from 'react';

function lazyPage<T extends Record<string, ComponentType>>(
  load: () => Promise<T>,
  name: keyof T & string,
) {
  return lazy(async () => {
    const mod = await load();
    const page = mod[name];
    if (!page) throw new Error(`页面 ${name} 未导出`);
    return { default: page };
  });
}

const Overview = lazyPage(() => import('@/pages/Overview'), 'Overview');
const DesktopPackages = lazyPage(() => import('@/pages/DesktopPackages'), 'DesktopPackages');
const CloudHomes = lazyPage(() => import('@/pages/CloudHomes'), 'CloudHomes');
const Artifacts = lazyPage(() => import('@/pages/Artifacts'), 'Artifacts');
const ArtifactDetail = lazyPage(() => import('@/pages/ArtifactDetail'), 'ArtifactDetail');
const Presets = lazyPage(() => import('@/pages/Presets'), 'Presets');
const Extensions = lazyPage(() => import('@/pages/Extensions'), 'Extensions');
const Kb = lazyPage(() => import('@/pages/Kb'), 'Kb');
const Accounts = lazyPage(() => import('@/pages/Accounts'), 'Accounts');
const Telemetry = lazyPage(() => import('@/pages/Telemetry'), 'Telemetry');
const KbAudit = lazyPage(() => import('@/pages/KbAudit'), 'KbAudit');
const KbMaintain = lazyPage(() => import('@/pages/KbMaintain'), 'KbMaintain');
const ProviderCatalog = lazyPage(() => import('@/pages/ProviderCatalog'), 'ProviderCatalog');
const Model = lazyPage(() => import('@/pages/Model'), 'Model');

export const ROUTES: { path: string; element: ReactNode }[] = [
  { path: '/overview', element: <Overview /> },
  { path: '/desktop', element: <DesktopPackages /> },
  { path: '/cloud-homes', element: <CloudHomes /> },
  { path: '/artifacts', element: <Artifacts /> },
  { path: '/artifacts/:artifactId/:version', element: <ArtifactDetail /> },
  { path: '/presets', element: <Presets /> },
  { path: '/extensions', element: <Extensions /> },
  { path: '/kb', element: <Kb /> },
  { path: '/kb-maintain', element: <KbMaintain /> },
  { path: '/kb-maintain/:vaultId', element: <KbMaintain /> },
  { path: '/provider-catalog', element: <ProviderCatalog /> },
  { path: '/model', element: <Model /> },
  { path: '/accounts', element: <Accounts /> },
  { path: '/telemetry', element: <Telemetry /> },
  { path: '/kb-audit', element: <KbAudit /> },
];
