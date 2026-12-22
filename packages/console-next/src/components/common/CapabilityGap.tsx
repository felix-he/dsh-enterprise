/**
 * @file 接口缺口呈现
 * @desc 研发标准 §10.3「接口待补齐」的唯一渲染：Badge warn 固定文案 + Tooltip 说明缺什么；
 *   包裹的控件由调用方以 disabled 形态传入，徽标位于其右侧 4px。禁用按钮收不到指针与焦点，
 *   因此 Tooltip 触发器是外层可聚焦容器，并以 aria-describedby 指向常驻的视觉隐藏说明文本
 *   （Tooltip 内容仅在打开时挂载，不能作为描述目标）。仅在对应 CAPABILITIES 键为 false 时由页面渲染，
 *   同一能力在一个页面只出现一次。
 * @author TraeCode
 */
import { useId, type ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface CapabilityGapProps {
  /** 缺什么：说明尚未接通的接口，如「需要管理端登记接口 POST /api/admin/artifacts」 */
  reason: string;
  /** 被禁用的控件；缺省时只渲染徽标（如数据节点） */
  children?: ReactNode;
}

export function CapabilityGap({ reason, children }: CapabilityGapProps) {
  const descId = useId();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-describedby={descId}
          className="inline-flex items-center gap-1 rounded-md border border-transparent outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {children}
          <Badge variant="warn">接口待补齐</Badge>
          <span id={descId} className="sr-only">
            {reason}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}
