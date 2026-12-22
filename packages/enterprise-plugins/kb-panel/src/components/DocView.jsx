/* global URL, Blob, AbortController */
// KB 面板 · 文档视图（文档头部 / 附件嵌入 / wikilink 解析）：react-markdown + remark-gfm + @flowershow/remark-wiki-link
// 集成形态（选型实证）：插件在 mdast 层把 [[...]] / ![[...]] 产出为带 data.hName（'a'/'img'/...）
// 的节点 → remark-rehype 变标准 hast 元素 → 本组件经 components.a / components.img（hast 标签名映射）
// 拦截处理；语法→节点归插件，解析/跳转语义全部自研（resolver 三级解析，不采用插件的 files 匹配）。
// 安全：不引入 rehype-raw（raw HTML 默认转义为文本）；自定义 urlTransform 仅额外放行
// kb-wikilink: / kb-embed: 两个内部 scheme，其余 URL 全走 react-markdown 官方默认白名单。
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkWikiLink from '@flowershow/remark-wiki-link';
import { kbCall } from '../rpc.js';
import { t } from '../locale.js';
import { frontmatterTitle, resolveWikiLink } from '../resolver.js';

const WIKILINK_SCHEME = 'kb-wikilink:';
const EMBED_SCHEME = 'kb-embed:';

// 插件 urlResolver 契约（3.4.0 dist 实证，与生产 bundle 内嵌实现一致）：urlResolver({ filePath,
// heading, isEmbed })——filePath 为原始目标（heading 已被插件剥离，v1 不做锚点跳转）；
// 产出内部 scheme 交由 components 层拦截
const remarkPlugins = [
  remarkGfm,
  [
    remarkWikiLink,
    {
      className: 'kbp-wl',
      newClassName: 'kbp-wl-new',
      aliasDivider: '|',
      urlResolver: ({ filePath, isEmbed }) =>
        isEmbed ? EMBED_SCHEME + filePath : WIKILINK_SCHEME + filePath,
    },
  ],
];

// urlTransform（选型实证风险）：默认白名单会剥自定义 scheme，必须显式放行且不放宽其余规则
function kbUrlTransform(url, key, node) {
  if (typeof url === 'string' && (url.startsWith(WIKILINK_SCHEME) || url.startsWith(EMBED_SCHEME)))
    return url;
  return defaultUrlTransform(url, key, node);
}

// 附件嵌入链：resolve(ref) → path → asset → blob URL 渲染；
// 缓存命中（字节）不发请求；blob URL 生命周期跟随本组件（卸载/文档切换即 revoke，红线「blob 不持久」）；
// 413/404 显示占位提示；401 交由 Panel 横幅（内容保留）
function AssetImg({ embedRef, vaultId, cache, alt, width, height, onAuthExpired }) {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let url = null;
    let cancelled = false;
    const ac = new AbortController();
    setState({ status: 'loading' });
    (async () => {
      const cached = cache.asset.get(vaultId, embedRef);
      if (cached) {
        url = URL.createObjectURL(new Blob([cached.bytes], { type: cached.mime }));
        if (!cancelled) setState({ status: 'ok', url });
        return;
      }
      const resolved = await kbCall('resolve', { vaultId, ref: embedRef }, ac.signal);
      if (!resolved.ok) {
        if (resolved.error?.code === 'kb/auth-expired') onAuthExpired();
        if (!cancelled) setState({ status: 'error', code: resolved.error?.code });
        return;
      }
      if (resolved.value?.kind !== 'asset') {
        if (!cancelled) setState({ status: 'error', code: 'kb/not-asset' });
        return;
      }
      const asset = await kbCall('asset', { vaultId, path: resolved.value.path }, ac.signal);
      if (!asset.ok) {
        if (asset.error?.code === 'kb/auth-expired') onAuthExpired();
        if (!cancelled) setState({ status: 'error', code: asset.error?.code });
        return;
      }
      cache.asset.put(vaultId, embedRef, {
        mime: asset.value.mime,
        bytes: asset.value.bytes,
        path: resolved.value.path,
      });
      url = URL.createObjectURL(new Blob([asset.value.bytes], { type: asset.value.mime }));
      if (!cancelled) setState({ status: 'ok', url });
    })();
    return () => {
      cancelled = true;
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [vaultId, embedRef, cache, onAuthExpired]);

  if (state.status === 'loading') {
    return (
      <span className="kbp-asset kbp-asset-loading" title={embedRef}>
        {alt || embedRef}
      </span>
    );
  }
  if (state.status === 'error') {
    const text =
      state.code === 'kb/too-large'
        ? t('assetTooLarge')
        : state.code === 'kb/not-found'
          ? t('assetNotFound')
          : state.code === 'kb/not-asset'
            ? t('assetNotAsset')
            : t('assetFailed');
    return (
      <span
        className="kbp-asset kbp-asset-error"
        title={t('assetErrorTitle', { ref: embedRef, text })}
      >
        {text}
      </span>
    );
  }
  return (
    <img
      className="kbp-asset"
      src={state.url}
      alt={alt || embedRef}
      loading="lazy"
      {...(width != null ? { width } : {})}
      {...(height != null ? { height } : {})}
    />
  );
}

function basenameOf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}

export default function DocView({ doc, vaultId, index, cache, onOpenDoc, onAuthExpired }) {
  const components = useMemo(
    () => ({
      // wikilink 拦截：href（kb-wikilink:）或 md 嵌入形态的 src（kb-embed:，插件对 ![[*.md]] 产出
      // 带 src 无 href 的 <a class="...transclusion">）→ 自研三级解析；命中面板内跳转，未命中不可点
      a(aProps) {
        const { children, href, src } = aProps;
        const target =
          typeof href === 'string' && href.startsWith(WIKILINK_SCHEME)
            ? href.slice(WIKILINK_SCHEME.length)
            : typeof href === 'string' && href.startsWith(EMBED_SCHEME)
              ? href.slice(EMBED_SCHEME.length)
              : typeof src === 'string' && src.startsWith(EMBED_SCHEME)
                ? src.slice(EMBED_SCHEME.length)
                : null;
        if (target !== null) {
          const hit = resolveWikiLink(index, target);
          if (hit) {
            return (
              <a
                className="kbp-wl"
                href={`#${hit}`}
                title={hit}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenDoc(hit);
                }}
              >
                {children}
              </a>
            );
          }
          return (
            <span className="kbp-wl kbp-wl-miss" title={t('wikilinkMissTitle', { target })}>
              {children}
            </span>
          );
        }
        const rest = { ...aProps };
        delete rest.node; // react-markdown 注入的原始 hast 节点，不透传 DOM
        delete rest.children;
        return (
          <a {...rest} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
      // 图片拦截：kb-embed: → 附件渲染链；其余（外链 markdown 图片）不加载，仅渲染替代文本（无网络外联）
      img(imgProps) {
        const { src, alt, width, height } = imgProps;
        if (typeof src === 'string' && src.startsWith(EMBED_SCHEME)) {
          return (
            <AssetImg
              embedRef={src.slice(EMBED_SCHEME.length)}
              vaultId={vaultId}
              cache={cache}
              alt={alt}
              width={width}
              height={height}
              onAuthExpired={onAuthExpired}
            />
          );
        }
        return (
          <span className="kbp-asset kbp-asset-blocked" title={t('externalImageBlocked')}>
            {alt || src}
          </span>
        );
      },
    }),
    [index, vaultId, cache, onOpenDoc, onAuthExpired],
  );

  // 头部：title（frontmatter.title 优先，回退服务端 title=H1/文件名）+ 路径面包屑
  const title = frontmatterTitle(doc.frontmatter) ?? doc.title ?? basenameOf(doc.path);
  return (
    <article className="kbp-doc">
      <header className="kbp-doc-head">
        <h1 className="kbp-doc-title">{title}</h1>
        <p className="kbp-crumb">{doc.path.split('/').join(' / ')}</p>
      </header>
      <div className="kbp-md">
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          urlTransform={kbUrlTransform}
          components={components}
        >
          {doc.content}
        </ReactMarkdown>
      </div>
    </article>
  );
}
