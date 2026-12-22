/**
 * @file 按篇维护工作区
 * @author felix-he
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  deleteAdminDoc,
  getAdminDoc,
  getAdminTree,
  putAdminDoc,
  type KbTreeNode,
} from '@/contracts/kb-maintain';
import { Input } from '@/components/ui/input';
import { MarkdownEditor } from './MarkdownEditor';
import { MarkdownPreview } from './MarkdownPreview';
import { NewDocDialog } from './NewDocDialog';
import { RenameDocDialog } from './RenameDocDialog';
import { SnapshotSheet } from './SnapshotSheet';
import { AssetUploadDialog } from './AssetUploadDialog';
import { VaultFileTree } from './VaultFileTree';
import { toEditorText } from './editor-text';
import { splitNoteSource } from './note-source';
import { cn } from '@/lib/utils';
import { KB_MAINTAIN_WORKSPACE_SHELL } from './workspace-frame';

const NEW_DOC_BASELINE = '# 新文档\n\n';

type ViewMode = 'source' | 'split' | 'preview';

function filterTree(nodes: KbTreeNode[], query: string): KbTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const walk = (list: KbTreeNode[]): KbTreeNode[] => {
    const out: KbTreeNode[] = [];
    for (const node of list) {
      if (node.type === 'dir') {
        const children = walk(node.children ?? []);
        if (children.length > 0) out.push({ ...node, children });
      } else if (
        node.path.toLowerCase().includes(q) ||
        (node.title ?? node.name).toLowerCase().includes(q)
      ) {
        out.push(node);
      }
    }
    return out;
  };
  return walk(nodes);
}

export interface DocWorkspaceProps {
  vaultId: string;
}

export function DocWorkspace({ vaultId }: DocWorkspaceProps) {
  const [tree, setTree] = useState<KbTreeNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState('');
  const [baselineText, setBaselineText] = useState('');
  const [serverSha, setServerSha] = useState<string | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);
  const [assetOpen, setAssetOpen] = useState(false);
  const [treeQuery, setTreeQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('preview');
  const loadSeq = useRef(0);
  const loadAbort = useRef<AbortController | null>(null);

  const isDirty =
    selectedPath !== null
      ? editorText !== baselineText
      : editorText.trim() !== '' && editorText !== NEW_DOC_BASELINE;

  const reloadTree = useCallback(async () => {
    const { tree: t } = await getAdminTree(vaultId);
    setTree(t);
  }, [vaultId]);

  useEffect(() => {
    void reloadTree().catch(() => setTree([]));
  }, [reloadTree]);

  const openDoc = useCallback(
    async (path: string) => {
      if (isDirty) {
        if (!window.confirm('当前文档有未保存的修改，放弃并打开另一篇？')) return;
      }
      loadAbort.current?.abort();
      const ac = new AbortController();
      loadAbort.current = ac;
      const seq = ++loadSeq.current;
      setLoadingDoc(true);
      try {
        const doc = await getAdminDoc(vaultId, path, ac.signal);
        if (seq !== loadSeq.current) return;
        const full = toEditorText(
          doc.frontmatter ? `---\n${doc.frontmatter}\n---\n\n${doc.content}` : doc.content,
        );
        setSelectedPath(path);
        setEditorText(full);
        setBaselineText(full);
        setServerSha(doc.sha256);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== loadSeq.current) return;
        toast.error(err instanceof ApiError ? err.message : '读取失败');
      } finally {
        if (seq === loadSeq.current) setLoadingDoc(false);
      }
    },
    [vaultId, isDirty],
  );

  async function save() {
    if (!selectedPath) return;
    try {
      const res = await putAdminDoc(vaultId, selectedPath, editorText, serverSha);
      setServerSha(res.sha256);
      setBaselineText(editorText);
      toast.success('已保存');
      await reloadTree();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('正文已被他人修改，请重新加载后再保存');
      } else {
        toast.error(err instanceof ApiError ? err.message : '保存失败');
      }
    }
  }

  async function removeDoc() {
    if (!selectedPath || !window.confirm(`删除 ${selectedPath}？`)) return;
    try {
      await deleteAdminDoc(vaultId, selectedPath);
      toast.success('已删除');
      setSelectedPath(null);
      setEditorText('');
      setBaselineText('');
      setServerSha(null);
      await reloadTree();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : '删除失败');
    }
  }

  const visibleTree = filterTree(tree, treeQuery);
  const noteTitle = splitNoteSource(editorText).title;
  const saveDisabled = !selectedPath || loadingDoc || (!isDirty && serverSha !== null);

  return (
    <div className={KB_MAINTAIN_WORKSPACE_SHELL}>
      <aside className="flex w-[260px] shrink-0 flex-col border-r bg-muted/30">
        <div className="border-b p-2">
          <Input
            value={treeQuery}
            onChange={(e) => setTreeQuery(e.target.value)}
            placeholder="过滤文件名"
            aria-label="过滤文件名"
            className="h-8"
          />
        </div>
        <div data-tree-scroll className="min-h-0 flex-1 overflow-auto">
          <VaultFileTree
            tree={visibleTree}
            selectedPath={selectedPath}
            onSelect={(p) => void openDoc(p)}
          />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-3 border-b px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">
              {noteTitle ?? (selectedPath ? '未命名' : '未选择文档')}
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground">
              {selectedPath ?? '从左侧打开一篇，或新建'}
              {isDirty ? ' · 未保存' : ''}
            </div>
          </div>
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={viewMode}
            onValueChange={(next) => {
              if (next === 'source' || next === 'split' || next === 'preview') setViewMode(next);
            }}
            aria-label="编辑视图"
          >
            <ToggleGroupItem value="preview">预览</ToggleGroupItem>
            <ToggleGroupItem value="source">源码</ToggleGroupItem>
            <ToggleGroupItem value="split">分栏</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <Button size="sm" variant="outline" onClick={() => setNewOpen(true)}>
            新建
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRenameOpen(true)}
            disabled={!selectedPath}
          >
            重命名
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAssetOpen(true)}>
            附件
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => void removeDoc()}
            disabled={!selectedPath}
          >
            删除
          </Button>
          <span className="mx-1 h-4 w-px bg-border" />
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSnapOpen(true)}
            disabled={!selectedPath}
          >
            快照
          </Button>
          <Button size="sm" className="ml-auto" onClick={() => void save()} disabled={saveDisabled}>
            保存
          </Button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
          <div
            className={cn(
              'min-h-0 border-r',
              viewMode === 'preview' && 'hidden',
              viewMode === 'source' && 'md:col-span-2',
            )}
          >
            <MarkdownEditor value={editorText} onChange={setEditorText} />
          </div>
          <div
            className={cn(
              'min-h-0 bg-background',
              viewMode === 'source' && 'hidden',
              viewMode === 'preview' && 'md:col-span-2',
            )}
          >
            <MarkdownPreview markdown={editorText} tree={tree} onOpenDoc={(p) => void openDoc(p)} />
          </div>
        </div>
      </div>
      <NewDocDialog
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={(path) => {
          if (isDirty && !window.confirm('放弃当前未保存内容并新建？')) return;
          setSelectedPath(path);
          setEditorText(NEW_DOC_BASELINE);
          setBaselineText(NEW_DOC_BASELINE);
          setServerSha(null);
        }}
      />
      <RenameDocDialog
        vaultId={vaultId}
        open={renameOpen}
        fromPath={selectedPath ?? ''}
        content={editorText}
        onClose={() => setRenameOpen(false)}
        onDone={(p, sha) => {
          setSelectedPath(p);
          setBaselineText(editorText);
          setServerSha(sha);
          void reloadTree();
        }}
      />
      <AssetUploadDialog vaultId={vaultId} open={assetOpen} onClose={() => setAssetOpen(false)} />
      <SnapshotSheet
        vaultId={vaultId}
        path={selectedPath}
        open={snapOpen}
        onClose={() => setSnapOpen(false)}
        onRestored={() => {
          if (selectedPath) void openDoc(selectedPath);
          void reloadTree();
        }}
      />
    </div>
  );
}
