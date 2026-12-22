/**
 * @file 只读文件树
 * @desc 研发标准 §6.2：由扁平路径列表构建目录树，原生列表 + 按钮组合，只读不提供增删改。
 *   形态照原型 .file-list / .file-row：外框描边圆角，行高 34、px-2.5、gap-2、13px，大小右对齐 12 muted；
 *   目录在前、文件在后，同级按名称排序；顶层目录默认展开；目录大小为其下文件之和（全量清单，不受路径过滤影响）。
 *   传 onSelect 时文件行可点选（选中 bg-secondary），用于调用方加载预览。
 *   可选 pathFilter：按完整路径子串区分大小写过滤，保留命中文件的祖先目录；过滤非空时自动展开命中路径的祖先；
 *   清空过滤不折叠已展开目录；selected 变化时展开其祖先目录。
 * @author felix
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FolderIcon } from 'lucide-react';

import { fileAncestorDirPaths } from '@/lib/artifact-detail';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface FileEntry {
  path: string;
  size: number;
}

interface TreeNode {
  name: string;
  path: string;
  size: number;
  file: boolean;
  children: TreeNode[];
}

function buildTree(files: FileEntry[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', size: 0, file: false, children: [] };
  for (const entry of files) {
    const parts = entry.path.split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const isFile = index === parts.length - 1;
      const path = parts.slice(0, index + 1).join('/');
      let child = node.children.find((c) => c.name === part && c.file === isFile);
      if (!child) {
        child = { name: part, path, size: 0, file: isFile, children: [] };
        node.children.push(child);
      }
      child.size += entry.size;
      node = child;
    });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(a.file) - Number(b.file) || a.name.localeCompare(b.name));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root.children);
  return root.children;
}

function visiblePathSet(files: FileEntry[], pathFilter: string | undefined): Set<string> | null {
  const q = pathFilter?.trim();
  if (!q) return null;
  const set = new Set<string>();
  for (const entry of files) {
    if (!entry.path.includes(q)) continue;
    set.add(entry.path);
    for (const dir of fileAncestorDirPaths(entry.path)) set.add(dir);
  }
  return set;
}

function nodeVisible(node: TreeNode, visible: Set<string> | null): boolean {
  if (!visible) return true;
  return visible.has(node.path);
}

export interface FileTreeProps {
  files: FileEntry[];
  /** 树的无障碍名称 */
  label: string;
  selected?: string | null;
  onSelect?: (path: string) => void;
  /** 完整路径子串过滤，区分大小写；目录体积仍按全量 files 汇总 */
  pathFilter?: string;
}

const ROW = 'flex h-[34px] w-full items-center gap-2 border-t pr-2.5 text-left text-meta';
const INDENT = 16;
const BASE_PADDING = 10;

export function FileTree({ files, label, selected, onSelect, pathFilter }: FileTreeProps) {
  const tree = useMemo(() => buildTree(files), [files]);
  const visible = useMemo(() => visiblePathSet(files, pathFilter), [files, pathFilter]);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(tree.filter((n) => !n.file).map((n) => n.path)),
  );

  useEffect(() => {
    if (!selected) return;
    const ancestors = fileAncestorDirPaths(selected);
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const p of ancestors) next.add(p);
      return next;
    });
  }, [selected]);

  useEffect(() => {
    const q = pathFilter?.trim();
    if (!q) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const entry of files) {
        if (!entry.path.includes(q)) continue;
        for (const dir of fileAncestorDirPaths(entry.path)) next.add(dir);
      }
      return next;
    });
  }, [pathFilter, files]);

  const toggle = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const render = (nodes: TreeNode[], depth: number) =>
    nodes.flatMap((node) => {
      if (!nodeVisible(node, visible)) return [];
      const indent = { paddingLeft: BASE_PADDING + depth * INDENT };
      const size = (
        <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
          {formatBytes(node.size)}
        </span>
      );
      if (!node.file) {
        const open = expanded.has(node.path);
        const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
        const childRows = open ? render(node.children, depth + 1) : [];
        return (
          <li key={`d:${node.path}`}>
            <button
              type="button"
              aria-expanded={open}
              className={cn(ROW, 'hover:bg-muted/40')}
              style={indent}
              onClick={() => toggle(node.path)}
            >
              <Chevron size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
              <FolderIcon size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
              <span className="truncate">{node.name}/</span>
              {size}
            </button>
            {open ? <ul>{childRows}</ul> : null}
          </li>
        );
      }
      const content = (
        <>
          <span aria-hidden="true" className="w-3.5 shrink-0" />
          <FileIcon size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-xs" title={node.path}>
            {node.name}
          </span>
          {size}
        </>
      );
      return (
        <li key={`f:${node.path}`}>
          {onSelect ? (
            <button
              type="button"
              aria-current={selected === node.path ? 'true' : undefined}
              className={cn(ROW, selected === node.path ? 'bg-secondary' : 'hover:bg-muted/40')}
              style={indent}
              onClick={() => onSelect(node.path)}
            >
              {content}
            </button>
          ) : (
            <div className={ROW} style={indent}>
              {content}
            </div>
          )}
        </li>
      );
    });

  const rows = render(tree, 0);

  return (
    <ul
      aria-label={label}
      className="overflow-hidden rounded-md border [&>li:first-child>*:first-child]:border-t-0"
    >
      {rows}
    </ul>
  );
}

/** 路径过滤后是否存在任何可见文件 */
export function fileTreeHasFilteredMatch(
  files: FileEntry[],
  pathFilter: string | undefined,
): boolean {
  const visible = visiblePathSet(files, pathFilter);
  if (!visible) return files.length > 0;
  return files.some((f) => visible.has(f.path));
}
