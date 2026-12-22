/**
 * @file 维护模块 markdown 源码编辑
 * @desc CodeMirror 6；受控 value 与磁盘加载同步
 * @author felix-he
 */
import { defaultKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';
import { toEditorText } from './editor-text';

/** 浅色用官方默认高亮；深色只用 One Dark 的着色，不套它的编辑器底色。两套都没有 themeType，不能同时挂。 */
function highlightExtensions(dark: boolean): Extension[] {
  return [
    EditorView.darkTheme.of(dark),
    syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle),
  ];
}

export interface MarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  className?: string;
}

export function MarkdownEditor({ value, onChange, className }: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const syncingRef = useRef(false);
  const { theme } = useTheme();
  onChangeRef.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = EditorState.create({
      doc: toEditorText(value),
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        markdown(),
        keymap.of(defaultKeymap),
        ...highlightExtensions(theme === 'dark'),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || syncingRef.current) return;
          onChangeRef.current(update.state.doc.toString());
        }),
        EditorView.theme({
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
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [theme]);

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
