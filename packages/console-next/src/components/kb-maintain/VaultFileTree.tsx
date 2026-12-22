/**
 * @file 维护模块 md 文件树
 * @author felix-he
 */
import { ChevronDownIcon, ChevronRightIcon, FileTextIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { KbTreeNode } from '@/contracts/kb-maintain';
import { cn } from '@/lib/utils';

const treeRow =
  'h-auto w-full justify-start gap-1 rounded px-2 py-1 text-left text-sm font-normal whitespace-normal text-foreground';

export interface VaultFileTreeProps {
  tree: KbTreeNode[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
}

function DirNode({
  node,
  selectedPath,
  onSelect,
  depth,
}: {
  node: KbTreeNode;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  depth: number;
}) {
  const [open, setOpen] = useState(true);
  const holdsSelection =
    selectedPath === node.path || (selectedPath?.startsWith(`${node.path}/`) ?? false);
  useEffect(() => {
    if (holdsSelection) setOpen(true);
  }, [holdsSelection]);
  if (node.type !== 'dir') return null;
  return (
    <div className="select-none">
      <Button
        type="button"
        variant="ghost"
        className={treeRow}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? (
          <ChevronDownIcon className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 truncate">{node.name}</span>
      </Button>
      {open &&
        node.children?.map((child) =>
          child.type === 'dir' ? (
            <DirNode
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ) : (
            <FileLeaf
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ),
        )}
    </div>
  );
}

function FileLeaf({
  node,
  selectedPath,
  onSelect,
  depth,
}: {
  node: KbTreeNode;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  depth: number;
}) {
  const active = selectedPath === node.path;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!active || !ref.current) return;
    const el = ref.current;
    const scroller = el.closest('[data-tree-scroll]');
    if (!(scroller instanceof HTMLElement)) return;
    const elRect = el.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    if (elRect.top < box.top) scroller.scrollTop -= box.top - elRect.top + 8;
    else if (elRect.bottom > box.bottom) scroller.scrollTop += elRect.bottom - box.bottom + 8;
  }, [active]);
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      aria-current={active ? 'true' : undefined}
      className={cn(
        treeRow,
        'gap-1.5',
        active && 'bg-background font-medium shadow-[inset_3px_0_0_0_var(--primary)]',
      )}
      style={{ paddingLeft: 24 + depth * 12 }}
      onClick={() => onSelect(node.path)}
    >
      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{node.title ?? node.name}</span>
    </Button>
  );
}

export function VaultFileTree({ tree, selectedPath, onSelect }: VaultFileTreeProps) {
  return (
    <div className="flex flex-col gap-0.5 py-2">
      {tree.map((node) =>
        node.type === 'dir' ? (
          <DirNode
            key={node.path}
            node={node}
            selectedPath={selectedPath}
            onSelect={onSelect}
            depth={0}
          />
        ) : (
          <FileLeaf
            key={node.path}
            node={node}
            selectedPath={selectedPath}
            onSelect={onSelect}
            depth={0}
          />
        ),
      )}
    </div>
  );
}
