/**
 * @file 装配包只读源码查看器
 * @desc CodeMirror 6：只读可选中复制，按路径挂语言并着色；长行横向滚动，不折行。
 * @author felix
 */
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import { EditorState, type Extension } from '@codemirror/state';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { EditorView, lineNumbers } from '@codemirror/view';
import { useEffect, useRef } from 'react';

import { toEditorText } from '@/components/kb-maintain/editor-text';
import { useTheme } from '@/hooks/useTheme';
import { artifactPreviewLanguage } from '@/lib/artifact-preview-language';
import { cn } from '@/lib/utils';

function languageExtensions(filePath: string): Extension[] {
  const kind = artifactPreviewLanguage(filePath);
  switch (kind) {
    case 'json':
      return [json()];
    case 'javascript':
      return [javascript()];
    case 'javascript-jsx':
      return [javascript({ jsx: true })];
    case 'javascript-typescript':
      return [javascript({ typescript: true })];
    case 'javascript-jsx-typescript':
      return [javascript({ jsx: true, typescript: true })];
    case 'css':
      return [css()];
    case 'html':
      return [html()];
    case 'yaml':
      return [yaml()];
    case 'markdown':
      return [markdown()];
    default:
      return [];
  }
}

/** 浅色用官方默认高亮；深色只用 One Dark 的着色，不套它的编辑器底色。两套都没有 themeType，不能同时挂。 */
function highlightExtensions(dark: boolean): Extension[] {
  return [
    EditorView.darkTheme.of(dark),
    syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle),
  ];
}

const viewerTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    fontFamily: 'ui-monospace, Consolas, monospace',
    background: 'transparent',
  },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'inherit' },
  '.cm-content': { padding: '12px 8px 24px' },
  '.cm-gutters': {
    background: 'transparent',
    borderRight: '1px solid var(--border)',
    color: 'var(--muted-foreground)',
  },
});

export interface ArtifactCodeViewerProps {
  filePath: string;
  value: string;
  className?: string;
}

export function ArtifactCodeViewer({ filePath, value, className }: ArtifactCodeViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncingRef = useRef(false);
  const { theme } = useTheme();

  // 正文更新不进依赖：走下面的 dispatch，避免重建视图丢掉滚动位置
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = EditorState.create({
      doc: toEditorText(value),
      extensions: [
        lineNumbers(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        ...languageExtensions(filePath),
        ...highlightExtensions(theme === 'dark'),
        viewerTheme,
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [filePath, theme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const next = toEditorText(value);
    const cur = view.state.doc.toString();
    if (cur === next) return;
    syncingRef.current = true;
    view.dispatch({ changes: { from: 0, to: cur.length, insert: next } });
    syncingRef.current = false;
  }, [value]);

  return (
    <div ref={hostRef} className={cn('h-full min-h-0 overflow-hidden bg-background', className)} />
  );
}
