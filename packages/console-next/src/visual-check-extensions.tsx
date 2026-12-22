import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { ExtensionListCard } from '@/components/extensions/ExtensionListCard';
import { ExtensionSheet } from '@/components/extensions/ExtensionSheet';
import type { Extension, ExtensionVersion, ExtensionVersionStatus } from '@/contracts/catalog';
import '@/styles/globals.css';

const makeVersion = (
  version: string,
  status: ExtensionVersionStatus,
  createdAt: string,
): ExtensionVersion => ({
  version,
  status,
  sha256: 'a'.repeat(64),
  size: 1024,
  createdAt,
  origin: 'original',
  upstreamRepo: null,
  upstreamVersion: null,
  license: 'MIT',
  siblingPackages: null,
  submittedBy: { id: 'test-account', displayName: '视觉测试账号' },
});

const extensions: Extension[] = [
  {
    id: 'history-plugin',
    type: 'plugin',
    name: '@example/history-plugin',
    displayName: '历史版本插件',
    description: '用于验证最新版本已下架时仍可打开详情。',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    versions: [
      makeVersion('1.2.0', 'unpublished', '2026-12-20T00:00:00.000Z'),
      makeVersion('1.1.0', 'published', '2026-12-19T00:00:00.000Z'),
      makeVersion('1.0.0', 'unpublished', '2026-12-18T00:00:00.000Z'),
    ],
  },
  {
    id: 'deleted-plugin',
    type: 'plugin',
    name: '@example/retired-plugin',
    displayName: '已下架插件',
    description: '用于验证三个操作按钮使用相同样式。',
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    versions: [
      makeVersion('0.9.0', 'unpublished', '2026-12-19T00:00:00.000Z'),
      makeVersion('0.8.0', 'unpublished', '2026-12-17T00:00:00.000Z'),
    ],
  },
  {
    id: 'active-plugin',
    type: 'plugin',
    name: '@example/active-plugin',
    displayName: '已上架插件',
    description: '用于对照已上架状态下的操作列。',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    versions: [makeVersion('2.0.0', 'published', '2026-12-18T00:00:00.000Z')],
  },
];

window.fetch = async (input) => {
  const url = new URL(String(input), window.location.origin);
  const path = url.pathname;
  const extensionId = path.match(/\/api\/extensions\/([^/]+)/)?.[1];
  const extension = extensions.find((item) => item.id === extensionId);

  if (extension && /\/review$/.test(path)) {
    return Response.json({
      scan: 'clean',
      violations: [],
      dshhub: { capabilities: ['visual-check'] },
      compatibilityCheck: { anchor: '0.3.0', range: '*', parsed: true, satisfied: true },
    });
  }
  if (extension) {
    return Response.json({
      ...extension,
      versions: extension.versions.map((version) => ({ ...version, downloadUrl: null })),
    });
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
};

function VisualCheck() {
  const [viewing, setViewing] = useState<Extension | null>(null);

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('open-details')) return;
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLButtonElement>('button[aria-label="查看历史版本插件详情"]')
        ?.click();
    }, 500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <main className="min-h-screen bg-background p-6">
      <header className="mb-4">
        <h1 className="text-xl font-semibold">插件与技能</h1>
      </header>
      <ExtensionListCard
        extensions={extensions}
        status="ready"
        refreshing={false}
        onRetry={() => undefined}
        onReview={setViewing}
        onPublish={() => undefined}
        onUnpublish={() => undefined}
        onDelete={() => undefined}
      />
      <ExtensionSheet
        extension={viewing}
        onClose={() => setViewing(null)}
        onUnpublishVersion={() => undefined}
      />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<VisualCheck />);
