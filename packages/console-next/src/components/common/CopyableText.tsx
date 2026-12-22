/**
 * @file 可复制文本
 * @desc 研发标准 §6.2 / §6.5：由 Button（ghost / iconXs）+ Tooltip + sonner toast 组合。
 *       复制的是 value（完整值），显示的是 display ?? value——截断显示时复制内容与显示不一致
 *       属违规（§6.5「复制内容与显示内容一致」按未截断值理解：不复制省略号）。
 *       成功后 toast「已复制」；等宽场景（版本号、散列、路径）传 mono
 * @author TraeCode
 */
import { CopyIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/copy-text';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface CopyableTextProps {
  /** 写入剪贴板的完整值（即使显示被截断/省略） */
  value: string;
  /** 显示文本，缺省显示 value */
  display?: string;
  /** 等宽渲染（标识类字段） */
  mono?: boolean;
}

export function CopyableText({ value, display, mono }: CopyableTextProps) {
  const shown = display ?? value;
  return (
    <span className="inline-flex items-center gap-1">
      <span className={mono ? 'font-mono text-xs tabular-nums' : undefined}>{shown}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="iconXs"
            aria-label={`复制 ${shown}`}
            onClick={() => {
              void copyText(value)
                .then(() => toast.success('已复制'))
                .catch(() => toast.error('复制失败'));
            }}
          >
            <CopyIcon size={14} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>复制</TooltipContent>
      </Tooltip>
    </span>
  );
}
