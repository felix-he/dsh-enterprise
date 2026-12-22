/**
 * @file 空态
 * @desc 研发标准 §5.5 / §6.2：请求成功且 0 条时卡片内的统一空态，由 lucide-react 图标 + 原生文本组合，
 *       不承载动作、不读取数据。形态照原型 assets/app.css 的 .empty（居中、py 44 × px 16、
 *       图标 20px muted、标题 14/20/500、说明 12/16 muted）。
 *       文案约定：desc 必须回答「为什么空 + 下一步」（§12.4 空态模板），禁止只写「暂无数据」
 * @author TraeCode
 */
import type { LucideIcon } from 'lucide-react';
import { InboxIcon } from 'lucide-react';

export interface EmptyStateProps {
  /** 空态标题，如「没有匹配的专家」 */
  title: string;
  /** 说明：为什么空 + 下一步动作，禁止只写「暂无数据」 */
  desc?: string;
  /** 语义图标（默认收件箱，原型各页按对象取图标，调用方可覆盖） */
  icon?: LucideIcon;
}

export function EmptyState({ title, desc, icon: Icon = InboxIcon }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-[44px] text-center">
      <Icon size={20} aria-hidden="true" className="mb-1 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      {desc ? <p className="text-xs text-muted-foreground">{desc}</p> : null}
    </div>
  );
}
