/**
 * @file 新建文档路径
 * @author felix-he
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface NewDocDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (path: string) => void;
}

export function NewDocDialog({ open, onClose, onCreate }: NewDocDialogProps) {
  const [path, setPath] = useState('');
  const normalized = path.trim().endsWith('.md') ? path.trim() : `${path.trim()}.md`;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建 markdown</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Input
            placeholder="目录/文件名.md"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            aria-label="相对路径"
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={!path.trim()}
            onClick={() => {
              onCreate(normalized);
              setPath('');
              onClose();
            }}
          >
            创建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
