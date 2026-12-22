/**
 * @file 选择要添加的模型
 * @desc §4.4 选择弹窗：搜索过滤、全选当前列表、添加所选并入表单 models（不落库）。
 * @author felix-he
 */
import { useEffect, useMemo, useState } from 'react';
import { Loader2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { DiscoveredModelPayload } from '@/lib/discovered-model';
import { cn } from '@/lib/utils';

export function DiscoverModelsDialog({
  open,
  models,
  onOpenChange,
  onAddSelected,
}: {
  open: boolean;
  models: DiscoveredModelPayload[];
  onOpenChange: (open: boolean) => void;
  onAddSelected: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setSelected([]);
  }, [open, models]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter((row) => {
      const id = row.id.toLowerCase();
      const name = (row.displayName ?? '').toLowerCase();
      return id.includes(q) || name.includes(q);
    });
  }, [models, search]);

  const modelIds = useMemo(() => models.map((m) => m.id), [models]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((row) => selectedSet.has(row.id));
  const someFilteredSelected =
    filtered.some((row) => selectedSet.has(row.id)) && !allFilteredSelected;

  const toggleAllFiltered = (checked: boolean) => {
    const filteredIds = filtered.map((m) => m.id);
    if (checked) {
      const next = new Set(selectedSet);
      for (const id of filteredIds) next.add(id);
      setSelected(modelIds.filter((id) => next.has(id)));
    } else {
      const remove = new Set(filteredIds);
      setSelected(selected.filter((id) => !remove.has(id)));
    }
  };

  const toggleId = (id: string, checked: boolean) => {
    if (checked) setSelected((prev) => (prev.includes(id) ? prev : [...prev, id]));
    else setSelected((prev) => prev.filter((item) => item !== id));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>选择要添加的模型</DialogTitle>
          <DialogDescription>以下是模型提供商的可用模型，勾选要添加的模型。</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Input
            value={search}
            placeholder="搜索模型"
            className="h-8 text-sm"
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="flex items-center gap-2 border-b pb-2">
            <Checkbox
              aria-label="全选"
              checked={allFilteredSelected ? true : someFilteredSelected ? 'indeterminate' : false}
              disabled={filtered.length === 0}
              onCheckedChange={(value) => toggleAllFiltered(value === true)}
            />
            <span className="text-xs text-muted-foreground">全选</span>
          </div>
          <div
            className={cn(
              'max-h-[min(50vh,320px)] overflow-y-auto rounded-md border',
              filtered.length === 0 && 'border-dashed',
            )}
            role="list"
            aria-label="可用模型列表"
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">无匹配模型</p>
            ) : (
              filtered.map((row) => (
                <label
                  key={row.id}
                  role="listitem"
                  className="flex cursor-pointer items-center gap-2.5 border-b px-3 py-2.5 last:border-b-0 hover:bg-muted/35"
                >
                  <Checkbox
                    checked={selectedSet.has(row.id)}
                    onCheckedChange={(value) => toggleId(row.id, value === true)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-sm [overflow-wrap:anywhere]">
                      {row.id}
                    </span>
                    {row.displayName && row.displayName !== row.id ? (
                      <span className="block text-xs text-muted-foreground">{row.displayName}</span>
                    ) : null}
                  </span>
                </label>
              ))
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            disabled={selected.length === 0}
            onClick={() => {
              onAddSelected(selected);
              onOpenChange(false);
            }}
          >
            添加所选
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 探测中按钮文案（与 §8.5 提交中一致） */
export function DiscoverLoadingLabel({ loading }: { loading: boolean }) {
  if (!loading) return <>获取可用模型</>;
  return (
    <span className="inline-flex items-center gap-1">
      <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
      获取中…
    </span>
  );
}
